# SPEC · Cuenta corriente por proveedor y local (saldos a favor v3)

**Fecha:** 2026-12-06 · **Autor:** diseño de producto (Fable) · **Estado:** para firma de diseño del dueño.
**Reemplaza a:** `DISENO-saldos-v2-2026-12-05` §1 (base por factura) y al PR #470 (mig 234, cabeza `fc711e6f`, pausado el 6-dic).
**Alcance:** solo diseño. Sin código ni migraciones. Sin nombres, cédulas, correos ni montos reales (los montos de la tabla
de casos son los de las baterías de prueba, ficticios).

Fuentes leídas: `ESTADO.md` (⚡ARRANQUE y reglas), `CLAUDE.md`, mig 234 de la rama y `PASE-234`, R46 (está en la copia de
trabajo de la ronda 8, **no** en la cabeza `fc711e6f` de la rama: si se rescata, hay que commitearla), migs 053, 207,
212, 216, 231, `CashTurno.tsx`, `InboxModule.tsx`, `AgregarAsistente.tsx`, `pago-notificar/pago.ts`, y los casos de los
verificadores r7 (V01–V19) y r8 (W01–W13). Prod leída el 6-dic en `begin read only … rollback` (solo conteos).

---

## 0. En una página

- **Qué cambia:** la pregunta deja de ser «¿esta factura se pagó de más?» y pasa a ser «¿a este proveedor, en este local,
  le pagamos más de lo que nos facturó, contando sus notas?». La cuenta es por **grupo** (proveedor + local + moneda).
- **La cuenta no usa el cruce factura ↔ pago** (foto, grupo, «elegir»). Por eso desaparecen de raíz los caminos que
  rompieron al #470: hermana sin pago, pago compartido, foto en otro pago, pago parcial, NC repartida, ±7 días, 20 %.
  En prod hoy solo 58 de los 213 pagos aprobados de la ventana están unidos a una FE: un modelo que dependa de ese
  vínculo no ve el 73 %.
- **Tres números por cuenta:** `exceso = pagado − facturado` · `neto = exceso + notas de crédito` ·
  `firme = notas de crédito firmes + min(0, exceso)`.
- **Confiable** = `firme ≥ ₡500`, la cuenta calza (`exceso ≤ ₡500`) y no tiene dudas de identidad. En palabras: **todo
  lo facturado está pagado y además hay notas de crédito del proveedor**. Un pago de más sin nota **nunca** es confiable
  solo: va «a revisar».
- **Prod hoy con este modelo:** 20 cuentas con cédula en 1 local · 3 con neto a favor · **0 confiables** · 3 «a revisar»
  (las 3 por pago de más) · 14 «le debemos» · 3 calzan. Las facturas que la 234 daba con base > 0 caen en cuentas que
  calzan, donde le debemos o «a revisar»: ninguna queda como saldo confiable (§8).
- **Lo que más pesa y no es de este modelo:** 21 de los 41 proveedores con pagos desde el corte **no tienen cédula**
  (102 de 213 pagos, 48 %). Sin cédula no hay con qué unir facturas y pagos: quedan «sin cuenta» hasta que la tarjeta de
  la 231 los resuelva. Es la palanca número uno de cobertura.

---

## 1. Modelo

### 1.1 La cuenta

Una **cuenta** = (cuenta de proveedor, local, moneda). Nunca se mezclan locales ni monedas. Multi-local desde el
diseño: hoy hay 1 local activo; con Nosara aparecen cuentas nuevas, no reglas nuevas.

**Cuenta de proveedor (identidad):**

| Pieza | Regla |
|---|---|
| Base | `suppliers.id` activo **con cédula** (231: 1 proveedor = 1 cédula, única entre activos). |
| FE → proveedor | Por cédula del emisor normalizada con `_cedula_norm` (231) contra `suppliers.cedula`. No por nombre. |
| Pago → proveedor | `cash_movements.supplier_id`. Nunca por `supplier_name` ni por texto. |
| Alias | No identifican para la cuenta (sirven en Caja para elegir). Un alias no une dos proveedores. |
| Otra cédula del mismo proveedor / fusionados | **Grupo declarado por el dueño** (D-4): «estos dos proveedores son la misma cuenta». Tabla de decisiones (solo inserción, `vigente`), sin tocar `suppliers` ni `cash_movements`. La cuenta suma a todos los del grupo. |
| Posible duplicado sin decidir | Si `proveedores_duplicados()` (231: mismo nombre normalizado o nombre contenido) lo empareja con otro activo que no está en su grupo → **duda de cuenta** `posible_duplicado` (nunca confiable) hasta que el dueño diga «es el mismo» o «son distintos». |
| Proveedor sin cédula | **Sin cuenta** (D-3). No es «a revisar»: se cuenta aparte y lleva a la tarjeta de emisores de la 231. |
| Emisor que es servicio por banco (211) | **Sin cuenta**: se paga fuera de Caja, la cuenta nunca cerraría. Fuera de alcance. |
| Proveedor marcado «no emite FE» (207) | **Sin cuenta**: el debe no se puede armar con FE. Prod hoy: 0. |

### 1.2 Qué entra (lista cerrada: 5 clases de movimiento)

`debe` = sube lo que le debemos · `haber` = lo baja. Todo lo que no cae en una fila de esta tabla **no entra** y queda
listado en «fuera de cuenta» con su motivo (invariante I-1: cada movimiento está en una cuenta o en esa lista, nunca en
dos, nunca perdido).

| Clase | Lado | Entra si… | Monto | Fecha del movimiento |
|---|---|---|---|---|
| **FE** (factura, tiquete, factura de compra) | debe | emitida desde el corte · local efectivo (con reclasificación 207) = el de la cuenta · no excluida ni rechazada por Hacienda · clase normal · total no nulo | `total_comprobante` | `fecha_emision` (día CR) |
| **ND** | debe | igual que FE. Todas cuentan (lado seguro), también sin unir. | total | `fecha_emision` |
| **NC** | haber | emitida desde el corte · del emisor y local de la cuenta · no excluida ni rechazada · efecto con plata según `_fe_notas` (212). Ver 1.3: **firme** o **en duda**. | total | `fecha_emision` |
| **Pago** | haber | `egreso_mercaderia` · `status = aprobado` hoy · con `supplier_id` del grupo · `location_id` de la cuenta · **registrado desde el corte** (`created_at ≥ corte`, regla 11: el registro es el día en que entró la factura a Caja) | **pago real** = `amount_crc` − aplicaciones vivas de créditos 053 **creados desde el corte** (1.4) | fecha real del pago (1.5) |
| **Devolución de plata** | debe | `ingreso` aprobado con `supplier_id` del grupo, local de la cuenta, desde el corte | monto | `created_at` |

**No entran, a propósito:**

- **El vínculo factura ↔ pago** (`fe_cruces`, `fe_pago_grupos`, `documents.linked_movement_id` como vínculo). Invariante
  I-2: cambiar, deshacer o rehacer un cruce o un grupo **no mueve ningún saldo**.
- **Los créditos de Caja 053** como movimiento (1.4): son la anotación de un saldo, no un hecho nuevo.
- Pagos pendientes o rechazados; egresos operativos o de personal; FE reclasificada «otra empresa» / «personal» /
  excluida (salen del debe y quedan como aviso en el detalle).
- Lo anterior al corte (1.6).

### 1.3 Notas de crédito: firme o en duda

Una NC es **firme** si cumple todo: efecto `anula`, `devolución` o `ajuste_precio` (automático o decidido por una
persona) · vínculo `unida` a una FE **de esta misma cuenta** (mismo grupo, local, moneda, desde el corte) · total no nulo
· no marcada «ya lo descontaron» · si es devolución, no devuelve más de lo comprado (`devolucion_excede` de `_fe_notas`;
**decisión del dueño 6-dic**, ronda 3 del #474).

| Situación de la NC | Trato |
|---|---|
| Firme | suma en `neto` y en `firme` |
| `por_decidir`, `excede`, devolución que devuelve más de lo comprado (`devolucion_excede`, como 212/216), sin unir, espera factura, sin factura, de varias facturas con alguna fuera de la cuenta, **histórica** (corrige una factura anterior al corte), otra moneda u otro local que su factura | **en duda**: suma en `neto`, no en `firme` → motivo `nc_en_duda` |
| `sin_efecto`, `sustituye` | no suma (no mueve plata) |
| «Ya lo descontaron» (decisión 212 vigente) | no suma en ningún lado. Se respeta lo que ya decidió una persona. Lado seguro: si lo descontaron pagando menos, el pago ya es menor. |
| NC repartida entre facturas de la **misma** cuenta | firme, **una sola vez** por su total (a nivel cuenta no hace falta prorratear) |

### 1.4 Créditos de Caja (053) y aplicaciones

- Un crédito 053 **no es un movimiento** de la cuenta: es la anotación en Caja de un saldo que la cuenta ya ve por los
  hechos (el pago de más o la NC). Contarlo sería sumar dos veces.
- Una **aplicación viva** de un crédito creado **desde el corte** baja el **pago real** del movimiento al que se aplicó
  (el movimiento conserva el monto de la factura; lo que salió de caja fue menos).
- Una aplicación de un crédito **anterior al corte** **no** baja el pago: es saldo inicial que se consume, vale como plata.
- Los créditos vivos del proveedor se **muestran al lado** del saldo («Caja ya tiene anotado ₡X»), sin entrar en la cuenta.
- Avisos (no bloquean): crédito cuyo movimiento de origen no está aprobado (prod: 2 de 4) · crédito aplicado desde el
  corte en un proveedor sin cédula (prod: 2).
- Prod: 4 créditos (todos «sobrepago», todos con origen), 3 desde el corte, 20 aplicaciones vivas (19 desde el corte, 17
  de un solo crédito: patrón de anticipo). 17 de los 213 pagos de la ventana tienen el pago real menor que el monto.
- `supplier_credits` no tiene local: una aplicación hereda el local del pago al que se aplicó. No hace falta más.

### 1.5 Fecha de cada movimiento (hallazgo 372)

- **Entrar o no a la ventana** se decide por `created_at` del movimiento (registro en Caja = llegada de la factura) y por
  `fecha_emision` de la FE. Así el pago y su factura caen del mismo lado del corte.
- **Estar pagado** se decide por `status = aprobado` **hoy**.
- **Cuándo se pagó** (para la foto por mes y lo que se muestra): última fila de `movement_edits` del movimiento con
  `changed.status.new = 'aprobado'`; si no hay, `created_at`. Es la misma regla que ya usa `pago-notificar`. `approved_at`
  no se lee (prod: 0 filas con valor en toda la tabla).
- Pago con fecha futura (reloj del teléfono): no cuenta hasta que llegue su fecha y deja la duda `pago_fecha_futura`.
- Peso en prod: 145 de 221 pagos aprobados tienen fila de auditoría; en 122 el pago fue otro día que el registro, en 9
  otro mes, y 8 se registraron antes del corte y se aprobaron después (con «fecha de aprobación» habrían entrado sin su
  factura: por eso la ventana va por registro).

### 1.6 Corte, ventana y período

- **Corte:** `fe_corte_historico()` = 2026-11-01 00:00 CR (firma del 30-nov; nunca hacia adelante).
- **Ventana:** acumulada, del corte a hoy (D-2). El saldo es uno solo, el de hoy.
- **Período:** el detalle se muestra **por mes** (facturado · notas · pagado · devoluciones · saldo del mes · acumulado).
  La foto de un mes cerrado se calcula con lo emitido y lo pagado hasta el fin de ese mes; es informativa.
- **Borde B-1 (pago de una factura anterior al corte registrada después):** si la foto unida al movimiento dice una
  fecha de factura anterior al corte **y a 60 días o menos antes del registro del pago** (`created_at`), el pago
  **sale** de la cuenta, con aviso (**decisión del dueño 6-dic: límite 60 días**). Una fecha más vieja se toma como mal
  leída y el pago queda (prod 6-dic: 20 de 21 fotos con fecha anterior al corte estaban a 148–5 113 días del registro;
  con el límite sale 1 pago). Sin foto, sin fecha o con fecha futura no se sabe: el pago entra y, si sobra, la cuenta cae
  en `pago_de_mas` («a revisar»), nunca en confiable.
  **Ronda 4 del #474 (decisión del dueño 6-dic):** la fecha de factura sale **solo** de documentos de tipo `factura`,
  `tiquete` o `factura_compra` (una proforma, un comprobante de pago u «otro» no la dan) y tiene que ser una fecha real
  (AAAA-MM-DD que existe) **no posterior al día del registro** del pago (hora CR); si no, el documento no tiene fecha.
  Con **varias** fechas de factura en un pago, B-1 lo saca solo si **todas** caen en su ventana; si las fechas no
  coinciden (una desde el corte y otra más vieja), el pago queda en la cuenta con la duda `pago_sin_fecha_factura`.
  **Ronda 5 (decisión del dueño 7-dic):** **todas** las facturas del pago (factura, tiquete, factura de compra) tienen que
  tener fecha válida; con una sola sin fecha válida (falta, es imposible o es futura), el pago no tiene fecha (duda) y
  **no sale por B-1**. La fecha se valida sin lanzar errores: solo años 2000–2099 y un día que exista; una lectura mala
  nunca rompe la cuenta de nadie.
- **Borde inverso (FE posterior al corte con pago registrado antes):** la FE queda en el debe sin su pago → «le
  debemos». Lado seguro (nunca inventa saldo). Aviso en el detalle. Prod: 0.
- **Sin saldo inicial.** Lo que el proveedor debía o le debíamos antes del corte no está en la cuenta. Queda escrito
  como límite L-2; un «saldo inicial firmado» sería otra spec.

### 1.7 Moneda (hallazgo 373)

- Una cuenta por moneda. La moneda de la FE es la de la FE. La del pago se **deriva**, porque `amount_crc` tiene dos
  sentidos:

| Cómo nació el pago | Señal | Sentido | Va a |
|---|---|---|---|
| Caja Diaria / Agregar, solo colones | `amount_usd = 0` | `amount_crc` = lo pagado | cuenta CRC |
| Bandeja con FE en USD | `amount_usd > 0` y `amount_crc ≈ amount_usd × TC` (o `currency = 'USD'`) | `amount_crc` es el equivalente, no plata aparte | cuenta USD por `amount_usd` |
| Caja Diaria mixto | `amount_usd > 0`, `currency = 'CRC'`, no calza con el TC | parte en ₡ + parte en $ | **duda** `pago_mixto`: en CRC cuenta solo `amount_crc`; la parte en $ se muestra, no se suma |
| No se puede saber (USD sin TC, etc.) | — | — | **duda** `pago_moneda_dudosa` |

- **Cuentas en USD: siempre «a revisar»** en esta entrega (D-5). No hay confiable en USD hasta que el sentido del monto
  se guarde en la fuente.
- Peso en prod: 1 pago con dólares desde el corte (mixto de Caja), 0 con `currency = 'USD'`; 7 FE en USD, 6 de emisores
  sin proveedor. Es chico hoy; crece con Nosara.

### 1.8 Pagos sin proveedor (hallazgo 375) y devoluciones sin proveedor

- Un egreso de mercadería sin `supplier_id` no cae en ninguna cuenta: va a «fuera de cuenta · sin proveedor». Efecto:
  esa cuenta muestra **menos** pagado → nunca crea un saldo a favor falso (lado seguro), pero tapa uno real.
- Prod desde el corte: **0** (los tres caminos existen en el código, hoy nadie los usó). Latente.
- Un `ingreso` de Caja no lleva proveedor (la categoría «Devolución de proveedor» va solo en el texto). Mientras haya en
  el local un ingreso de esa categoría sin asignar, las cuentas de ese local con neto a favor llevan la duda
  `devolucion_sin_asignar`. Prod desde el corte: 0 (3 ingresos adicionales, ninguno de esa categoría).
- Arreglo en la fuente: PR 4 (D-7). Asignar a mano lo ya cargado: PR 3, por tabla de decisiones (no se escribe
  `cash_movements`; invariante I5 intacto).

### 1.9 Pagos parciales y grupos (hallazgo 374)

**Resuelto por diseño:** la cuenta suma pagos por proveedor, no por factura. Dos pagos parciales, un pago que cubre tres
facturas o un grupo sin monto dan el mismo saldo. `fe_pago_grupos` no se lee. Que una factura admita un solo pago sigue
siendo una limitación del **cruce** (fuera de alcance acá). Prod: 0 grupos vigentes.

---

## 2. Confiable, a revisar y qué se ve

### 2.1 La cuenta (única, en un solo lugar)

```
debe    = FE + ND + devoluciones de plata
pagado  = Σ pago real
exceso  = pagado − debe                      (sin notas de crédito)
neto    = exceso + NC firmes + NC en duda
firme   = NC firmes + min(0, exceso)
```

`firme` dice: de las notas firmes, cuánto queda después de cubrir lo que todavía le debemos. Los pagos **cancelan
deuda, nunca fabrican saldo**: por eso `firme ≤ NC firmes` y `firme ≤ neto` siempre.

### 2.2 Estados

| Estado | Condición | Qué se muestra |
|---|---|---|
| **Confiable** | `firme ≥ ₡500` **y** `exceso ≤ ₡500` **y** ninguna duda de cuenta | «{Proveedor} te debe ₡{firme}» · por N notas de crédito |
| **A revisar** | `neto ≥ ₡500` y no es confiable | «Puede que {Proveedor} te deba hasta ₡{neto}» + motivos en palabras + qué hacer |
| Al día / le debemos | `neto < ₡500` | no se lista (solo el conteo). Esto no es cuentas por pagar. |
| Sin cuenta | 1.1 | conteo aparte con el motivo (sin cédula · servicio · no emite FE) |

- **Mínimo ₡500** (firma del dueño): se aplica a `firme` y a `neto`. El mismo ₡500 es la tolerancia de «calza» (D-6):
  redondeos de efectivo no tumban una cuenta.
- La comparación es con el valor crudo (`numeric`), sin redondear ni formatear (lección de la ronda 8).

### 2.3 Motivos de «a revisar» (lista cerrada)

Uno por cada dato de entrada de la cuenta, no uno por camino:

| Motivo | Cuándo | Qué hace la persona |
|---|---|---|
| `pago_de_mas` | `exceso > ₡500`: se pagó más de lo facturado (pago doble, monto mal tecleado, factura que no llegó, factura en papel, factura anterior al corte) | mira los pagos del período; si falta una FE, espera o la reclama |
| `nc_en_duda` | hay NC en duda (1.3) y sin ellas no llega a confiable | decide la nota en «Notas por resolver» (212) |
| `posible_duplicado` | 1.1 | el dueño dice «es el mismo» (grupo) o «son distintos» |
| `otro_local` | el mismo grupo tiene en otro local una cuenta con `exceso < −₡500` (se compensa) | revisa a qué local es cada factura |
| `fe_sin_local` | el emisor tiene FE desde el corte sin local (receptor distinto) | resuelve el local de esa FE |
| `devolucion_sin_asignar` | 1.8 | asigna el ingreso a su proveedor |
| `pago_mixto` / `pago_moneda_dudosa` / `moneda_usd` | 1.7 | revisa el pago |
| `pago_fecha_futura` | 1.5 | corrige la fecha |
| `total_nulo` | una FE o nota del emisor sin total | relee el comprobante |
| `pago_sin_fecha_factura` | un pago de la cuenta no tiene foto con una fecha de factura legible desde el corte (sin foto, sin fecha legible, o una fecha anterior al corte que B-1 no saca por tener más de 60 días). Ronda 4: cuenta solo un documento de tipo factura, tiquete o factura de compra, con fecha real y no posterior al día del registro; y si el pago tiene varias fechas de factura, **todas** tienen que ser desde el corte (fechas que no coinciden → la duda). Puede ser el pago de una factura vieja que tapa una FE nueva. **No cambia ningún saldo**: el pago sigue en la cuenta; solo bloquea «confiable». **Decisión del dueño 6-dic** (ronda 3 del #474) | sube la foto de la factura o confirma de qué factura es el pago |

Las «dudas de cuenta» que **bloquean confiable aunque `firme ≥ ₡500`** son todas menos `pago_de_mas` y `nc_en_duda`
(esas dos ya están dentro de la fórmula).

### 2.4 Quién ve qué

| Rol | Ve | Decide (PR 3) |
|---|---|---|
| Owner | todo: confiables, a revisar, sin cuenta, detalle por mes, «Caja ya tiene anotado» | grupo de proveedores · asignar · confirmar / descartar un «a revisar» |
| Contador | lo mismo que el owner (lectura idéntica: invariante I-6) | asignar · confirmar / descartar (como en las notas, 212 D8). **No** arma grupos (231: identidad es del dueño) |
| Manager | **nada**. La función responde 42501 y no hay entrada de menú (decisión del 1-dic). Sigue viendo el «Saldo a favor» de Caja 053, que ya ve hoy. | — |
| Cajero y resto | nada (42501) | — |

Pantalla (PR 2): «Proveedores que nos deben», en el lugar de la tarjeta vieja. Tres contadores arriba (Confiables · A
revisar · Sin cuenta). Tocar una fila abre el estado de cuenta por mes con cada movimiento y su fecha. Sin botones que
muevan plata en esta entrega. Voseo (pantalla interna).

---

## 3. Casos de los verificadores en el modelo nuevo

Montos = los de las baterías (ficticios). «Antes» = lo que pedía el verificador sobre la 234.
Regla de lectura: **ningún caso puede dar «confiable» por un pago de más.**

### 3.1 Ronda 7 (`ver-470r7/propio/casos.sql`)

| Caso | Qué arma | Antes | Modelo nuevo | Por qué |
|---|---|---|---|---|
| V01 | pago 11 000 antes del corte, FE 10 000 después, crédito sin origen ese día | 0 | **Le debemos** (no se lista) | el pago está fuera de la ventana; la FE queda en el debe. Aviso «FE con pago anterior al corte» |
| V02 | igual, el vuelto volvió como ingreso antes del corte | 0 | Le debemos | ídem |
| V03 | igual, sin crédito ni ingreso (era el control «1000»; r8 lo pasó a 0) | 0 | Le debemos | ídem |
| V04 | pago al proveedor A, crédito cargado a su duplicado por nombre B | 0 | **A revisar** · `pago_de_mas` + `posible_duplicado` | exceso 1 000 sin NC; el crédito no entra en la cuenta |
| V05 | vuelto como ingreso sin `supplier_id`, con el nombre en el texto | 0 (daba 1000) | A revisar · `pago_de_mas` (+ `devolucion_sin_asignar` si es de esa categoría) | sin NC no hay confiable |
| V06 | un pago 11 500 cubre F 10 000 + G 1 500; solo F tiene foto | 0 | **Al día** | debe 11 500 = pagado 11 500. La hermana se resuelve sola |
| V07a | crédito «sobrepago» vivo nacido del pago | 0 | A revisar · `pago_de_mas`, con «Caja ya tiene anotado ₡1 000» | el crédito se muestra, no cuenta |
| V07b | ese crédito borrado sin rastro | 0 | A revisar · `pago_de_mas` | el resultado no depende de que el crédito exista |
| V08a/b | pago rechazado / pendiente | 0 | Le debemos | solo cuenta lo aprobado |
| V08c | re-aprobado | 1000 | A revisar · `pago_de_mas` | exceso 1 000 sin NC: lo mira una persona |
| V09 | pago ₡11 000 + $5 (mixto) | ≤ 1000 | A revisar · `pago_de_mas` + `pago_mixto` | en CRC cuenta solo la parte en ₡; los $ se muestran |
| V10 | pago en USD sobre FE en colones | 0 `moneda` | CRC: le debemos · USD: a revisar `moneda_usd` | cada moneda en su cuenta |
| V11 | FE en USD, pago en colones | 0 | USD: le debemos · CRC: a revisar `pago_de_mas` | ídem |
| V12 | crédito del proveedor 1 h después del corte | 0 | A revisar · `pago_de_mas` | el crédito no cambia la cuenta |
| V13 | ingreso con proveedor por 1 000 | 0 | **Al día** | el ingreso va al debe: 11 000 − (10 000 + 1 000) = 0 |
| V14 | foto en el pago P1 (10 000) y grupo en P2 (11 000), los dos aprobados | 0 | A revisar · `pago_de_mas` (exceso 11 000) | la factura está pagada dos veces: es justo lo que hay que mirar; el vínculo no importa |
| V15 | pago al 130 % | 0 | A revisar · `pago_de_mas` | no hace falta la regla del 20 % |
| V16 | crédito anterior al corte aplicado por ₡50 | 0 | A revisar · `pago_de_mas` (exceso 1 000) | crédito anterior al corte = saldo inicial, vale como plata |
| V17 | pago 2 h en el futuro | 0 | Le debemos + duda `pago_fecha_futura` | no cuenta hasta su fecha |
| V18 | FE 9 999,99 y pago 10 000,49 | 0,50 exacto | **Al día** (0,50 < ₡500), valor crudo | sin redondeo |
| V19 | invariante 0 ≤ base ≤ pagado neto | — | Invariantes I-1 a I-6 (§6) | — |

### 3.2 Ronda 8 (`ver-470r8/propio/casos.sql`)

| Caso | Qué arma | Antes | Modelo nuevo | Por qué |
|---|---|---|---|---|
| W01 | P1 11 500 cubre F + G; G agrupada a un pago rechazado | F 0 | **Al día** | lo rechazado no cuenta; debe = pagado |
| W02 | G con foto en un pago pendiente | F 0 | Al día. Si ese pago se aprueba: a revisar `pago_de_mas` 1 500 (G pagada dos veces: correcto) | — |
| W03 | G es de **otra cédula** del mismo proveedor | F 0 | Con grupo declarado: **al día**. Sin grupo: cuenta A a revisar `pago_de_mas` (+ `posible_duplicado` si el nombre se parece), cuenta B le debemos | nunca confiable en ninguno de los dos |
| W04 | G emitida 2 días antes del corte, sin pago; P1 cubre las dos | F 0 | A revisar · `pago_de_mas` (1 500) | G está fuera de la ventana; sin NC no hay confiable |
| W05 | hermana sin pago a −7 días | F 0 | **Le debemos** (pagado 11 000 − debe 11 500) | no hay ventana de días |
| W05b | control a −8 días | 1000 | Le debemos (mismo resultado que W05) | el borde de ±7 días deja de existir |
| W06 | cédula de la hermana con guiones | F 0 | Al día | `_cedula_norm` |
| W07 | G (1 500) anulada por NC; P1 11 500 pagó F + G | F 0 | **Confiable ₡1 500** | se pagó todo lo facturado y una factura se anuló: el proveedor debe esos 1 500. El «0» de antes era la base de F; el saldo era de G y la 234 no lo podía ver. Límite L-1 |
| W08 | G reclasificada «otra empresa» | F 0 | A revisar · `pago_de_mas` (1 500), con aviso de la FE reclasificada | G sale del debe |
| W09 | crédito 5 min antes del corte, pago 5 min después | F 0 | A revisar · `pago_de_mas` | el crédito no entra; no hay borde de reloj |
| W10 | ingreso 5 min antes del corte | F 0 | A revisar · `pago_de_mas` | ídem |
| W11 | G con pago propio parcial de 100; P1 cubrió F + G | F ≤ 100 | **Al día** (exceso 100 < ₡500) | — |
| W12 | hermana a +7 días 23:59 | F 0 | Le debemos | sin borde de hora |
| W13 | invariantes | — | I-1 a I-6 | — |

**Diferencias a propósito con la 234:** (1) V08c y W05b ya no «miden 1000»: un pago de más sin NC es siempre «a
revisar». (2) W07 pasa a confiable. Las dos van en D-1.

### 3.3 Casos nuevos que la batería tiene que sumar

| Caso | Esperado |
|---|---|
| N01 · F pagada exacta + NC parcial después | Confiable = NC |
| N02 · el caso de prod: F1 pagada de más, F2 pagada de menos por lo mismo | Al día |
| N03 · F pagada exacta + NC, y otra FE nueva sin pagar mayor que la NC | Le debemos |
| N04 · NC llega antes de pagar y se paga neto | Al día |
| N05 · NC que anula + FE re-emitida sin pagar (Y01 de la 234) | Al día |
| N06 · NC marcada «ya lo descontaron» | no suma |
| N07 · NC histórica (corrige una FE anterior al corte) | A revisar `nc_en_duda` |
| N08 · anticipo → crédito 053 → 5 facturas cubiertas con aplicaciones | Al día en cada paso (pago real) |
| N09 · proveedor sin cédula con pagos | Sin cuenta |
| N10 · deshacer y rehacer cruce, grupo y foto | ningún saldo cambia (I-2) |
| N11 · pago con foto de factura anterior al corte (B-1) | el pago sale; con aviso |
| N12 · mismo grupo, dos locales: exceso en uno y deuda en el otro | A revisar `otro_local` |
| N13 · `firme` exactamente 500 / 499,99; `exceso` exactamente 500 / 500,01 | bordes del mínimo |

---

## 4. Qué pasa con la 216 y con la 234

### 4.1 Tarjeta vieja «Saldos a favor» (212 / 216)

- Hoy la alimentan `fe_saldos_a_favor` (212) y las claves `saldo_a_favor` y `pagada_con_nc_posterior` del JSON de
  `fe_conciliacion` (212, cuerpo vigente de la 216). Es por factura: tiene el mismo defecto que la 234.
- **Pantalla:** se retira en su PR aparte (ya en curso). Esta spec no lo toca.
- **Base:** en esta entrega **no se toca nada** (D-9). `fe_conciliacion` tiene guardas de md5 en otras migraciones y es
  el corazón del cruce; `fe_saldos_a_favor` queda sin quien la llame. Se saca por migración propia, con firma, cuando la
  cuenta nueva lleve dos semanas en prod. Los `.sql` de la 212 y la 216 se quedan (regla 10).
- **Lo que se conserva y se usa:** `_fe_notas` (efecto y vínculo de cada nota: una sola verdad) y las decisiones de
  personas de `fe_nota_decisiones` («ya lo descontaron» incluido).
- Entre el retiro de la tarjeta y el PR 2 no hay pantalla de saldos. Es aceptable: hoy lo que muestra es falso.

### 4.2 La 234 y el PR #470

- **No se mergea.** `_fe_saldo_base` y `fe_saldos` no se reutilizan: la lista blanca, los motivos por factura, la
  hermana a ±7 días y el 20 % no tienen lugar en el modelo nuevo.
- **Número:** la 234 queda «no se usa» en `migraciones-reservadas.json` (como la 225). Lo nuevo arranca en **235**.
- **Se rescata** (a la rama nueva, por copia, no por merge):

| De la 234 | Uso nuevo |
|---|---|
| Ayudantes de la batería (`fe`, `pago`, `foto`, `agrupar`, `clasif`, `sup`, `aislar`, comparación con valor crudo) | base de la batería nueva |
| Casos V, W, Y, Z, R, P y los de los dos verificadores | se portan todos; el esperado cambia según §3 |
| Oráculo (secuencias de eventos al azar con cuenta a mano en Python) | mismo motor, otra cuenta: mucho más corta |
| Corredor de mutaciones y `--p2-staging sembrar · medir · limpiar` | igual |
| `234_prod_lectura.sql` (leer prod antes de que exista la función y comparar después) | mismo patrón para la 235 |
| Guarda de md5, permisos owner/contador con 42501, `stable` + `security definer` + `search_path` | igual |
| R46 | se reescribe: «una cuenta de plata que depende de un vínculo hecho por personas hereda todos sus huecos: el saldo se arma por grupo y el vínculo solo se muestra». Hoy R46 no está en la cabeza de la rama |
| D-4 del 5-dic («lo no medible no vale; lo mira una persona») | sigue: es el estado «a revisar» |

- D-1 del 5-dic (derivar por factura) queda reemplazada por esta spec. D-2 y D-3 del 5-dic eran del PR de «aplicar»:
  fuera de alcance acá (§7).

---

## 5. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación | ¿Firma? |
|---|---|---|---|---|
| **D-1** | Qué es «confiable» | (a) solo NC firmes sobre una cuenta que calza; el pago de más siempre «a revisar» · (b) también el pago de más cuando no hay dudas · (c) nada es confiable hasta que una persona lo confirme | **(a)**. En prod los 3 netos a favor de hoy son pago de más y ninguno tiene NC: con (b) serían 3 «confiables» sin respaldo del proveedor | diseño |
| **D-2** | Ventana | (a) acumulada desde el corte, con foto por mes · (b) mes calendario cerrado · (c) móvil de 90 días | **(a)**. Con (b) una factura de fin de mes pagada el 2 da saldo falso en los dos meses | diseño |
| **D-3** | Proveedores sin cédula (21 de 41 con pagos; 48 % de los pagos) | (a) «sin cuenta» hasta tener cédula, con el conteo a la vista · (b) armar la cuenta por nombre | **(a)**, y priorizar la tarjeta de la 231. Por nombre vuelve el problema del duplicado | diseño |
| **D-4** | Otra cédula del mismo proveedor / duplicados | (a) grupo declarado por el dueño en una tabla de decisiones · (b) esperar a una fusión real de proveedores · (c) no agrupar | **(a)**. No toca `suppliers` ni Caja y se deshace. Prod hoy: 0 proveedores con dos cédulas | diseño + mig (PR 3) |
| **D-5** | Cuentas en USD | (a) siempre «a revisar» hasta guardar el sentido del monto en la fuente · (b) confiable con mínimo de $1 · (c) no calcular USD | **(a)**. Hoy es 1 pago y 1 proveedor | diseño |
| **D-6** | Tolerancia para decir que una cuenta «calza» | (a) el mismo ₡500 · (b) ₡0 · (c) el margen del proveedor (207) | **(a)**: un solo número que recordar | diseño |
| **D-7** | Pagos e ingresos sin proveedor (375) | (a) exigir proveedor en los 3 caminos de egreso de mercadería y pedirlo en «Devolución de proveedor» (PR 4, lo ve el personal) · (b) solo avisar en la cuenta | **(a)**, después del PR 2. Hoy pesa 0: no bloquea | diseño + validación física |
| **D-8** | Fecha del pago (372) | (a) derivarla (`movement_edits` → `created_at`), sin tocar Caja · (b) empezar a escribir `approved_at` al aprobar | **(a)** ahora; (b) a la cola con su propia firma (toca el camino de plata de Caja) | diseño |
| **D-9** | Tarjeta vieja en la base (`fe_saldos_a_favor`, claves del JSON) | (a) no tocar ahora; sacar con migración propia a las dos semanas de la cuenta en prod · (b) sacar en la 235 | **(a)**: la 235 queda solo de lectura y sin tocar `fe_conciliacion` | diseño |
| **D-10** | PR #470 y número 234 | (a) cerrar sin mergear; 234 «no se usa»; rescatar batería, oráculo y casos · (b) mergear la 234 y sumar la cuenta al lado · (c) reusar el número | **(a)**. Dos cuentas de saldo en prod es peor que ninguna | sí (cierre del PR) |
| **D-11** | Pago de una factura anterior al corte (B-1) | (a) sale de la cuenta si la foto lo dice · (b) entra y que caiga en «a revisar» | **(a)**: hoy saca 1 de los 3 «a revisar» | diseño |

---

## 6. Plan en PRs chicos

Numeración: `migraciones-reservadas.json` llega a la 234; ledger de prod 233; próximo libre **235**. Cada PR registra su
número. Un solo PR de plata abierto por vez. P1: máximo 3 rondas por PR.

### Invariantes (valen para todos los PRs; cada uno con su prueba y su mutación)

| # | Invariante |
|---|---|
| I-1 | **Partición:** cada FE, nota, pago e ingreso de la ventana está en exactamente una cuenta o en «fuera de cuenta» con un motivo. Σ de las cuentas + Σ de afuera = Σ de los hechos. |
| I-2 | **Independencia del cruce:** crear, cambiar o deshacer `fe_cruces`, `fe_pago_grupos` o el vínculo de una foto no cambia ningún `exceso`, `neto` ni `firme`. (Única lectura de la foto: su fecha, para B-1 y para `pago_sin_fecha_factura`.) **Excepción aceptada (dueño, 6-dic):** como B-1 lee la fecha de la foto vinculada, mover una foto con fecha vieja de un pago a otro sí puede cambiar el saldo; y vincular o desvincular una foto puede poner o sacar la duda `pago_sin_fecha_factura` (eso no cambia cifras, solo el estado). |
| I-3 | `firme ≤ NC firmes` y `firme ≤ neto`. Confiable ⇒ `exceso ≤ 500` y ninguna duda de cuenta. |
| I-4 | Sin NC firme no hay confiable, pase lo que pase con pagos, créditos, ingresos, fechas o vínculos. |
| I-5 | La cuenta de un local = la misma cuenta leyendo sin filtro de local. |
| I-6 | Owner y contador leen lo mismo; manager, cajero y `anon` reciben 42501. Nada escribe (`stable`). I5 del repo: ninguna migración escribe `cash_movements`. |

### PR 0 · Docs (sin migración)

- Spec al repo (`docs/specs/`), 234 «no se usa» en el JSON, ⚡ARRANQUE, R46 reescrita, #470 cerrado con link a la spec.
- **Aceptación:** Gate verde; `supabase/migraciones.test.ts` pasa; ningún dato real en el texto.

### PR 1 · Mig 235 `cc_proveedor_cuenta` — la cuenta, solo lectura

- **Qué:** una función interna con **los movimientos** (una fila por movimiento: cuenta, clase, lado, monto, fecha,
  firme / en duda / fuera y motivo), otra interna que **agrega** por cuenta (`debe`, `pagado`, `exceso`, `neto`, `firme`,
  estado, motivos) y dos públicas para owner y contador: lista de saldos y estado de cuenta por mes de una cuenta. Sin
  tablas. Las notas salen de `_fe_notas`; el local efectivo, de la misma regla que usa el cruce (una sola verdad).
  **No llama** a `fe_conciliacion` ni la modifica.
- **No toca:** Caja, `supplier_credits`, `credit_applications`, `fe_conciliacion`, `_fe_notas`, pantallas, sagrados.
- **Aceptación:**
  1. Todos los casos de §3.1, §3.2 y §3.3 dan lo de la tabla.
  2. I-1 a I-6, cada uno con al menos una mutación que muerde.
  3. Oráculo: ≥ 12 secuencias × 120 pasos; después de cada paso las tres cifras y el estado de cada cuenta = la cuenta a
     mano en Python; I-2 se prueba con eventos de cruce, grupo y foto intercalados.
  4. Lectura de prod antes del merge (patrón `234_prod_lectura.sql`) = la de esta spec corrida ese día; después del
     merge, la función = esa lectura. Referencia del 6-dic en §8.
  5. **P2** (abajo).
  6. Verificador independiente (plata + esquema). Si encuentra un camino nuevo, tiene que caer en una de las 5 clases de
     1.2 o en un motivo de 2.3; si no cae, es un defecto del modelo y se vuelve a esta spec, no se agrega una condición.
- **Firma:** sí (migración en prod). Lo que ve el personal: nada.

**Medición P2 del PR 1**

| Qué | Cómo |
|---|---|
| Volumen | ×3 de prod del día. Referencia 6-dic: 263 facturas + 9 notas desde el corte, 221 pagos aprobados (253 egresos de mercadería), 20 aplicaciones, 64 proveedores → sembrar ≈ 790 FE, 30 notas, 660 pagos, 60 aplicaciones, + 3 600 FE históricas de relleno |
| Dónde | staging, sembrar · medir · limpiar. R45: staging tiene que tener `movement_edits` y `credit_applications` con datos; si no, se siembran, y si no se puede, se mide en prod en solo lectura y el PR lo dice |
| Qué se mide | lista de saldos y estado de cuenta de la cuenta más grande: mediana de 6 corridas intercaladas con `fe_conciliacion` sola |
| Meta | lista < **400 ms** y ≤ ×1,0 de `fe_conciliacion` sola (no la llama: tiene que ser más liviana; en prod hoy `fe_conciliacion` tarda ~177 ms en una corrida suelta) · detalle de una cuenta < 200 ms |
| Parada | sobre la meta: no se pide la firma |

### PR 2 · Pantalla «Proveedores que nos deben» (sin migración)

- **Qué:** §2.4. Owner y contador. Contadores, lista, estado de cuenta por mes, «Caja ya tiene anotado», motivos en
  palabras con qué hacer. Sin acciones de plata. Guía SOP de Inventario / Compras en el mismo PR.
- **Aceptación:** pruebas de render por rol (manager y cajero no ven ni la entrada); textos sin jerga (`pago_de_mas` →
  «Se pagó más de lo facturado»); `satori-verificar` en staging con capturas por rol; **validación física del dueño**.
- **Estado (8-dic):** PR en borrador, rama `claude/cuenta-corriente-pr2-pantalla`. La prueba de B-1 que quedaba pendiente
  (D-11: el aviso cuando un pago sale por la fecha de la foto) está en `InvCuentaCorriente.render.test.tsx`.

### PR 3 · Mig 236 `cc_decisiones` — lo que decide una persona

- **Qué:** tres registros de solo inserción con `vigente` (patrón 207 / 212): **grupo** de proveedores (owner) ·
  **asignación** de un ingreso o de un egreso sin proveedor a un proveedor (owner y contador), sin escribir
  `cash_movements` · **revisión** de una cuenta «a revisar»: «confirmado, nos debe ₡X» o «no nos debe» con nota
  obligatoria (owner y contador). Una revisión vale mientras `neto` no cambie; si cambia, vuelve a «a revisar».
- **Aceptación:** cada decisión se deshace y deja rastro (quién, cuándo, nota); I-1 sigue valiendo con asignaciones;
  W03 pasa de «a revisar» a «al día» al declarar el grupo; manager 42501; batería + oráculo + mutaciones; P2 otra vez.
- **Firma:** sí. Validación física (botones nuevos para el dueño y el contador).

### PR 4 · Caja en la fuente (375) — sin migración

- **Qué:** los tres caminos de egreso de mercadería (Caja manual, Bandeja con proveedor vacío, Agregar sin nombre) no
  guardan sin proveedor; el ingreso «Devolución de proveedor» pide el proveedor. No toca sagrados.
- **Aceptación:** pruebas de los tres caminos; offline sigue andando; guía 6.2 Caja al día; **validación física** (lo usa
  el cajero). Va **después** del PR 2 (D-7).

### PR 5 · Créditos pedidos (G-029) — propuesta para firma, con migración

**Estado:** propuesta. Decisión del dueño del 8-dic (G-029); **no se construyó** en el PR 2: la pantalla deja un lugar
vacío y oculto al lado del saldo (`data-lugar="creditos-pedidos"`, sin texto ni datos) para no mostrar nada falso.

- **Qué es:** un «crédito pedido» es lo que alguien le reclamó al proveedor (nota de crédito, devolución o descuento que
  prometió y todavía no llegó). Se anota por cuenta (proveedor + local + moneda) con monto, fecha, quién lo pidió y nota.
- **Se ve al lado del saldo, sin bajar la deuda:** «Crédito pedido ₡X (desde el DD-MM)». No entra en `debe`, `pagado`,
  `exceso`, `neto` ni `firme` (§2.1 queda igual) ni cambia el estado; I-1 a I-6 siguen valiendo tal cual.
- **Se cierra solo o a mano:** cuando llega la NC firme que lo cubre (misma cuenta, monto dentro de ₡500) o cuando una
  persona lo da por cobrado / perdido con nota. Nunca se borra: registro de solo inserción con `vigente` (patrón 207/212).
- **Avisos a 7 y 15 días** sin que llegue la nota: a manager / compras, contador y dueño. El manager recibe el aviso de su
  local aunque no vea la cuenta corriente (§2.4 no cambia: ve el aviso, no el saldo).
- **Quién:** pedir — owner, contador y manager / compras de su local; cerrar a mano — owner y contador.
- **Lleva esquema** (tabla de decisiones + función de lista y de avisos), firma del dueño, batería con mutaciones, P2 y
  validación física. Número: el próximo libre del bloque al abrir el PR.
- **Para firmar:** (a) los tres roles que piden · (b) el cierre automático por NC dentro de ₡500 · (c) por dónde llegan
  los avisos (Inicio «Para hacer hoy» primero; correo después).

### Cola (no bloquea)

- Mig 237: sacar `fe_saldos_a_favor` y las claves viejas (D-9), dos semanas después del PR 1 en prod.
- `approved_at` al aprobar (D-8 b) · sentido del monto en USD en la fuente (D-5) · N pagos por factura en el cruce (374).

---

## 7. Fuera de alcance

- **Aplicar o cobrar el saldo** (convertirlo en crédito 053, descontarlo de un pago): era el PR 2 de saldos v2. Necesita
  esta cuenta estable en prod primero. Otra spec.
- **Cuentas por pagar** («le debemos»): la cuenta lo calcula pero no se muestra como producto.
- Saldo inicial firmado al corte · servicios pagados por banco · proveedores que no emiten FE · compras sin proveedor.
- Cambios a `fe_conciliacion`, al cruce o a los sagrados.

**Límites conocidos (se escriben en la guía):**

- **L-1:** «confiable» supone que cada pago aprobado al proveedor fue por facturas de ese proveedor. Si un pago incluyó
  algo sin documento (W07 en su otra lectura), la cuenta no lo puede saber. Por eso «confiable» habilita reclamar, no
  mover plata sola.
- **L-2:** no hay saldo inicial. Una NC de noviembre sobre una factura de octubre va «a revisar», nunca confiable.
- **L-3:** una FE que todavía no llegó deja la cuenta en `pago_de_mas` unos días. No es confiable, así que no engaña.
- **L-4:** una cuenta con compras a crédito casi nunca da saldo a favor, aunque tenga NC: en neto le debemos. Es la
  decisión del dueño del 6-dic, no un defecto.

---

## 8. Medición en prod (6-dic, solo lectura, solo conteos)

| Qué | Valor |
|---|---|
| Locales activos / con movimientos desde el corte | 1 / 1 |
| Proveedores activos / con cédula | 64 / 21 |
| FE desde el corte (facturas + tiquetes / notas de crédito / notas de débito) | 263 / 9 / 0 |
| FE de emisores sin proveedor | 77, de 18 emisores |
| Emisores con proveedor / proveedores con dos cédulas | 21 / 0 |
| Egresos de mercadería pagados desde el corte (aprobados / pendientes / rechazados) | 221 / 32 / 0 |
| De esos, registrados desde el corte y con proveedor (la ventana de la cuenta) | 213 (los otros 8 se registraron antes del corte) |
| Pagos de la ventana unidos a una FE por el cruce / sin foto | 58 / 36 |
| Cuentas (proveedor × local) con algún movimiento | 41: **20 con cédula**, 21 sin cédula |
| Pagos en cuentas con cédula / sin cédula | 111 / 102 |

**Saldo neto a favor por mes (cuentas con cédula, CRC, acumulado desde el corte):**

| Foto | Cuentas | Neto ≥ ₡500 | Confiable | A revisar | Le debemos | Calza |
|---|---|---|---|---|---|---|
| Fin de noviembre | 20 | 4 | 1 | 3 | 12 | 5 |
| Hoy (6-dic) | 20 | **3** | **0** | **3** | 14 | 3 |
| Hoy con B-1 (D-11 a) | 20 | 2 | 0 | 2 | — | — |

- Los 3 «a revisar» de hoy son `pago_de_mas`, ninguno tiene NC. Con D-1 (b) serían 3 confiables.
- El confiable de fin de noviembre dejó de serlo en diciembre porque llegaron facturas nuevas sin pagar: en neto ya no
  nos debe. Es el comportamiento buscado.
- Cuentas con NC: 4 (las 4 con NC firme). Notas: 3 anulan, 4 devolución, 1 histórica, 2 que no cuentan (1 rechazada).
- Las facturas que la 234 daba con base > 0 (aproximadas como «conciliada con pago aprobado mayor que el total»): caen
  en 4 cuentas → 1 calza, 2 le debemos, 1 a revisar. Ninguna confiable.

**Peso de los hallazgos de G-026:**

| Hallazgo | Medida | Trato |
|---|---|---|
| 372 · `approved_at` | 0 filas con valor en toda la tabla. De 221 pagos aprobados: 145 con fila de auditoría, 76 sin (nacieron pagados). 122 aprobados otro día que el registro, 9 otro mes, 8 registrados antes del corte y aprobados después | **Resuelto** por derivación (1.5, D-8). Escribir la columna: cola |
| 373 · dos sentidos de `amount_crc` | 1 pago con dólares (mixto de Caja), 0 con `currency = 'USD'`; 7 FE en USD (6 sin proveedor) | **Resuelto del lado seguro** (1.7, D-5): se deriva y USD va «a revisar». Guardar el sentido: cola |
| 374 · grupos sin monto, un pago por factura | 0 grupos vigentes | **Resuelto por diseño** (1.9): la cuenta no usa el vínculo. El cruce sigue igual: fuera de alcance |
| 375 · egreso sin proveedor | 0 desde el corte (aprobados y pendientes) | **Lado seguro** (1.8): va a «fuera de cuenta». Arreglo en la fuente: PR 4 (D-7) |
