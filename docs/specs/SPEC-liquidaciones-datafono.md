# SPEC — Liquidaciones de datáfono (retenciones para el contador y cruce con el PoS)

**Estado:** PROPUESTA (30-nov-2026). SPEC de investigación / decisión: **no autoriza código ni esquema.** Cada fase se
construye con el OK del dueño y, donde la tabla de fases dice 🖊️, con su firma. Todo borrador de esquema está marcado
**«requiere firma»**.
**No cambia nada de hoy:** Caja, Propinas, Ventas, la ingesta de facturas electrónicas y los archivos sagrados quedan
igual. Las funciones de la 067 no se tocan (ESTADO regla 6, §6).
**Verificado contra:** `main` = `749d615` · prod en solo lectura (`SELECT`) · 6 liquidaciones reales del buzón (leídas,
no copiadas).

**Construido (31-dic, fases 0 y 1, PR en borrador con firma):** migración 350, [PASE-350](../pases/PASE-350-datafono-liquidaciones.md). Donde la
realidad o la aceptación mandaron otra cosa que este texto: (1) las cuentas cierran **exactas**, no ± 0,01 (§3.3, §4): con esa tolerancia un PDF
alterado en un céntimo pasaba; (2) `FE_EXCLUIR_REMITENTES` (§3.1) **ya existía** como `FE_NO_PROVEEDOR` desde la 209: no se agregó otra;
(3) una liquidación «revisar» **no guarda montos** y puede no tener lote ni local; (4) el batch del PDF trae un prefijo de letras; (5) el permiso del
manager usa `puede_ver_local_estricto` (sin local asignado, ninguno); (6) el script corre cada 30 min, porque la cuota se comparte con `fe-correo`;
(7) mismo lote con otro PDF (§5): una leída bien **reemplaza** a una sin leer, que queda de rastro; (8) cierre y depósito tienen que caer de 0 a 10
días después del corte, y un renglón desconocido hasta el mensaje final deja «revisar» (después, solo si parece plata: un saludo no frena); (9) una «sin leer» se puede dar por vista,
sin sumar; (10) en liquidaciones viejas
la retención ISR viene vacía en todo el documento: vale 0 si la cuenta cierra, con `ret_isr_informada = false`; (11) el mismo remitente manda el día 1 un **resumen del mes anterior**, que esta spec no conocía: se guarda y se anota en la
bitácora, sin fila ni suma; (12) elegir entre dos versiones leídas bien de un lote (§5) y bajar el PDF (D7) quedan para la fase 2; hoy la versión solo se avisa.

Ejemplos: **todos ficticios** (terminal `80000001`, montos inventados). El nombre del banco, el remitente, los números de
terminal, de afiliado y de cuenta y los montos reales no van a este repo (público).

## 0. Resumen en una página

| Pregunta | Respuesta corta |
|---|---|
| ¿Qué llega? | Un correo por **lote** (terminal + moneda + corte del banco), sin texto en el cuerpo y con **un PDF de una página** con texto real (no escaneado). No trae XML, CSV ni Excel. |
| ¿Cómo se lee? | Script de Apps Script en el buzón → Edge nueva `liq-ingesta` (portón `x-liq-secret`) → se guarda el PDF y se lee con un parser que **se comprueba solo** (§3.3). Mismo patrón que `fe-ingesta`. |
| ¿Qué ve el contador? | En «Finanzas», pestaña «Datáfonos»: total del mes por concepto (bruto, comisión, retención IVA, retención renta, neto depositado), por datáfono y moneda, exportable. |
| ¿Qué ve gerencia? | Cruce por día y turno: lo que liquidó el banco contra lo cobrado con tarjeta en el PoS, con la diferencia a la vista y su explicación más probable (propina con tarjeta). |
| ¿Rompe la regla 6? | No. El cruce sale de **una función nueva, solo de totales y solo para gerencia** (§6). El equipo sigue sin ver medios de pago. |
| ¿Por datáfono contra el PoS? | **Hoy no se puede:** el PoS no guarda qué datáfono cobró cada factura. Por datáfono se ve lo liquidado; el cruce con el PoS es por día y por turno (§6.3). |

Recomendación: **opción A** (§8): ingesta automática con el patrón de las facturas electrónicas, en 4 fases (§9).

## 1. Lo que existe hoy (verificado)

### 1.1 El correo (6 liquidaciones del 29 y 30-nov, leídas con el conector, solo lectura)

| Pieza | Qué se vio |
|---|---|
| Buzón | El mismo de las facturas de proveedores, donde ya corre `fe-correo`. Unos 6 correos por día; cerca de 100 en 30 días. |
| Asunto | «Nota de Crédito», el banco, un **número de lote de 24 dígitos** y el nombre comercial. |
| Cuerpo | Vacío. Todo está en el adjunto. |
| Adjunto | Un PDF de ~50 KB, una página, generado por un reporteador (texto con fuentes incrustadas y mapa Unicode: se extrae limpio, sin OCR). |
| Hoy `fe-correo` | Los etiqueta `fe-sin-xml` (tienen adjunto y ningún XML) y suma al conteo «sin XML» de la pantalla de control. Ruido a limpiar (§3.1). |

Contenido del PDF (título «LIQUIDACION DEL COMERCIO»):

| Bloque | Campos |
|---|---|
| Afiliado | nombre, número de afiliado, número de depósito (vacío en lo visto) |
| Depósito | fecha de depósito, número de cuenta, beneficiario (vacío), banco |
| Lote | fecha de cierre, **terminal** (8 dígitos), **batch**, **lote** (24 dígitos) |
| Detalle de compras | una fila por grupo de tarjetas (la marca salió «No definida» en todas): monto, vouchers, comisión, retención IVA, retención ISR, neto |
| Cierre | «SubTotal Compras» y «TOTALES» (remisiones, y las mismas seis columnas) |

El lote de 24 dígitos se descompone así (se cumple en las 20 liquidaciones del 26 al 30-nov, por asunto):

```
270152301 80000001 188 1501      ← ejemplo ficticio
└ batch ┘ └termin.┘ └m┘ └ddmm┘
AADDDHHMM            188 = CRC · 840 = USD
```

- **batch** = año (2) + día del año (3) + hora del corte del banco (4). Cortes vistos: `1601`, `2201`, `2301` y `0001`.
- **moneda** = código ISO numérico. El mismo datáfono liquida colones y dólares en **lotes y cuentas distintos**.
- La «fecha de cierre» y la de depósito del corte de las 23:01 salen con el **día siguiente**; el `ddmm` del lote
  conserva el día del corte. Para el cruce manda el lote, no la fecha de cierre (§6.2).

### 1.2 El PoS y lo cobrado con tarjeta (prod, solo lectura)

| Pieza | Qué se verificó |
|---|---|
| `pos_ndf_tickets` | Tiene `tarjeta_crc`, `dolares_tarjeta`, `efectivo_crc`, `electronico_crc`, `turno` (`mañana` / `noche`), `cajero_login`, `local`. Es el **único** lugar donde está lo cobrado con tarjeta. |
| Dólares con tarjeta | `dolares_tarjeta` vale 0 en **todas** las facturas cerradas desde ene-2024: el PoS guarda el cobro en dólares ya convertido dentro de `tarjeta_crc`. El banco lo liquida en dólares: hay diferencial cambiario (§6.4). |
| Datáfono o lote | **No existe** en el PoS: ninguna columna dice qué terminal cobró. |
| Pagos mixtos | Hay facturas con tarjeta + efectivo; `tarjeta_crc` nunca supera el total. |
| Cierre de caja | `cash_cierres_dia` y `cash_sessions` solo tienen efectivo. No hay total de tarjeta en caja. |
| Propina con tarjeta | La voluntaria no está en la factura del PoS; se declara en Propinas (`tip_entries.tip_amount_crc`, por turno). |
| Funciones de la 067 | `pos_ventas_tickets_rango`, `pos_ventas_lineas`, `pos_ventas_latido`: sin medios de pago, para gerencia **y** equipo. No sirven para el cruce y **no se amplían**. |
| Acceso directo | `pos_ndf_*` ya está cerrada a `owner` / `manager` / `contador` (regla 6). Gerencia ya puede leer medios de pago; el equipo, no. |

**Prueba de factibilidad (29-nov, un día real):** el lote del corte de las 16:01 contra el turno mañana del PoS dio
la misma cantidad de vouchers que de facturas con tarjeta, y la diferencia de monto coincidió con la propina
electrónica declarada de ese turno salvo unidades de colón. En la noche el banco quedó por debajo de «PoS + propina
electrónica» entre 1 % y 4 %, según a qué noche se asigne el lote de las 00:01; es compatible con propina por SINPE
(que no pasa por datáfono). Conclusión: **el cruce por turno funciona si se suma la propina electrónica declarada**;
la noche hay que validarla con un mes completo (fase 0).

### 1.3 El patrón a reutilizar (migs 199 / 201 / 203)

`scripts/apps-script/fe-correo/` (disparador cada 15 min, etiquetas por mensaje, topes de cuota) → Edge `fe-ingesta`
(`verify_jwt = false`, secreto en cabecera comparado en tiempo constante, *fail-closed*, sin CORS) → lógica en módulos
puros con vitest (`src/shared/fe/`) → RPC `security definer` solo para `service_role` → tablas con RLS de solo
lectura, bitácora sin contenido del correo, latido por cuenta y bucket privado con el original por sha256.

## 2. Objetivo y alcance

1. **Contador:** total del mes por concepto y por moneda, por local, con el detalle por lote y exportable.
2. **Gerencia:** cruce por día y turno contra el PoS, con diferencias visibles y explicables.
3. **Control:** saber si falta una liquidación o si el banco cambió el formato, sin que nadie revise el buzón.

Fuera de alcance (no se construye acá): asientos contables o envío a QuickBooks · conciliación contra el estado de
cuenta bancario · contracargos y reclamos · cambiar el cierre de caja · cruce factura por factura (no hay con qué).

## 3. Fuente y parseo

### 3.1 Script del buzón (`scripts/apps-script/liq-correo/`, una copia por cuenta)

- Consulta propia: adjunto PDF, desde `LIQ_DESDE`, remitente en `LIQ_REMITENTES` (**obligatoria**: sin lista no manda
  nada), sin etiquetas `liq-*`. El remitente va **solo** en la propiedad del script, nunca en el archivo.
- Manda a la Edge **solo** `{ fuente, lote, pdfs: [{ b64 }] }` (y `latido`). Nunca asunto, remitente, cuerpo ni nombre
  del adjunto.
- Etiquetas por mensaje: `liq-procesada` (200) · `liq-error` (4xx: lo mira el contador) · sin etiqueta = reintento
  (red o 5xx; la ingesta es idempotente).
- Topes: PDF ≤ 500 KB, ≤ 10 por pedido, 20 mensajes y 45 s por corrida (cuotas ya medidas en `fe-correo`).
- **Convivencia con `fe-correo`:** hoy etiqueta estos correos `fe-sin-xml`. Se agrega a `fe-correo` la propiedad
  `FE_EXCLUIR_REMITENTES` para que no los toque. Las etiquetas `liq-*` son independientes: nada se pisa.

### 3.2 Edge `liq-ingesta` (nueva; `verify_jwt = false`, portón `x-liq-secret`)

Copia el esqueleto de `fe-ingesta`: método, tamaño, secreto ≥ 32 en tiempo constante y *fail-closed*, sobre validado,
`service_role`. Secreto **propio** (`LIQ_INGESTA_SECRET`): se rota sin tocar el de las facturas. Por cada PDF:

1. sha256 → sube el original al bucket privado `liq-pdf` (`<sha>.pdf`, sin sobrescribir).
2. Extrae el texto con posiciones (biblioteca de PDF para Deno; se elige en la fase 0, §9).
3. `parseLiquidacion(items)` (módulo puro, §3.3) → `{ estado, motivos, cabecera, lineas }`.
4. RPC `datafono_ingestar(jsonb)`: una liquidación = una transacción (cabecera + líneas + bitácora, o nada).

Respuestas como en `fe-ingesta`: 200 guardado o duplicado · 401 · 413 · 400 · 422 PDF ilegible (queda guardado y en
bitácora) · 500 reintentar. Código de Edge en `main` = cambio en prod (regla 2): entra con firma.

### 3.3 Parser que se comprueba solo (`src/shared/liq/parseLiquidacion.ts`)

Se lee **el adjunto**, no el cuerpo (está vacío) ni el asunto (solo trae el lote). El parser no confía en posiciones
fijas: ubica **rótulos** y lee el valor que queda debajo o a la derecha. Da `ok` **solo si se cumplen todas**:

| # | Comprobación | Si falla |
|---|---|---|
| 1 | Está el título y los rótulos de terminal, batch, lote y las seis columnas | `revisar` · «formato desconocido» |
| 2 | Lote = 24 dígitos y se descompone en batch + terminal + moneda (188 / 840) + ddmm, **iguales** a los campos Terminal y Batch del PDF | `revisar` |
| 3 | Por fila: `neto = monto − comisión − retención IVA − retención ISR` (± 0,01) | `revisar` |
| 4 | Suma de filas = «SubTotal Compras» = «TOTALES», columna por columna (± 0,01), y vouchers enteros | `revisar` |
| 5 | Fechas válidas; el día del batch coincide con el `ddmm` del lote | `revisar` |
| 6 | Ningún monto negativo ni fila con rótulo desconocido (devolución, contracargo, ajuste) | `revisar` · «fila no prevista» |

Reglas de robustez:

- **`revisar` nunca suma.** Una liquidación sin leer bien no entra a los totales ni al cruce; la pantalla muestra
  «N liquidaciones sin leer» y el mes queda marcado **incompleto**. Mejor un total que avisa que le falta, que uno mal.
- El PDF original queda siempre guardado: si el banco cambia el formato se corrige el parser y se **reprocesa** desde
  el bucket (`parser_version` en cada fila; función de reproceso solo para `service_role`).
- Números con coma de miles y punto decimal; el parser rechaza cualquier otro formato en vez de adivinar.
- Sin IA para leer montos: la lectura es determinista. (`extract-document` no se usa acá.)
- PDF con clave, escaneado o de más de una página con filas partidas: `revisar`, nunca un total parcial.

## 4. Modelo de datos (borrador, **requiere firma**) — migración nueva (número: próxima libre según orden de entrada a prod)

Hoy: ledger prod = 208, la 209 la reserva #401; el número lo toma la próxima libre del bloque 200–249 según orden de entrada a prod. Se registra en
`supabase/migraciones-reservadas.json` recién en el PR que la construya.

| Tabla | Para qué | Columnas clave |
|---|---|---|
| `datafono_terminales` | Terminal → local. La carga el owner (sin borrar: `activo = false`). | `terminal` (pk), `location_id`, `alias` («Barra», «Salón 1»), `activo`, sello de quién y cuándo |
| `datafono_liquidaciones` | Una fila por lote. | `lote` (**único**), `location_id` (null si el terminal no está cargado), `terminal`, `batch`, `moneda` (`CRC` / `USD`), `corte_en` (fecha + hora del batch), `jornada` (date, §6.2), `fecha_cierre`, `fecha_deposito`, `cuenta_ult4`, `remisiones`, `monto`, `vouchers`, `comision`, `ret_iva`, `ret_isr`, `neto`, `pdf_path`, `pdf_sha256`, `estado` (`ok` / `revisar` / `terminal_desconocido`), `motivo`, `parser_version`, `fuente`, `recibido_en` |
| `datafono_liquidacion_lineas` | Filas del «Detalle de compras». | `liquidacion_id`, `n`, `detalle`, `monto`, `vouchers`, `comision`, `ret_iva`, `ret_isr`, `neto` |
| `datafono_versiones` | Otro PDF con el **mismo lote** y distinto contenido (reemisión del banco). | `lote`, `pdf_sha256`, `pdf_path`, `recibido_en`, `resuelta_por`, `resuelta_en` |
| `datafono_tasas` | Tasas esperadas, con vigencia (§7). | `location_id`, `vigente_desde`, `tasa_ret_iva`, `tasa_ret_isr`, `tasa_comision_crc`, `tasa_comision_usd` |
| `datafono_ingesta_bitacora` / `datafono_ingesta_latido` | Qué pasó con cada PDF y última corrida del script. | como `fe_ingesta_*`, sin contenido del correo |

Decisiones de diseño:

- **Qué no se guarda en tablas:** nombre y número de afiliado, beneficiario y número de cuenta completo. De la cuenta,
  solo los **últimos 4** (para que el contador sepa a cuál cayó). El original completo vive en el bucket privado.
- **Monedas separadas siempre.** Ninguna columna mezcla colones y dólares; la conversión es solo de pantalla (§6.4).
- Restricciones en la base, no solo en el parser: `neto = monto − comision − ret_iva − ret_isr` (± 0,01) cuando
  `estado = 'ok'`; `(location_id is null) = (estado = 'terminal_desconocido')`; motivo obligatorio si no es `ok`.
- Al cargar un terminal nuevo, sus liquidaciones `terminal_desconocido` pasan a `ok` con ese local (función del owner).
- Bucket `liq-pdf` privado, sin políticas: solo `service_role`.
- Vuelta atrás: `scripts/sql/<n>_rollback.sql` (n = número que tome la migración) (tablas nuevas, nada vivo depende de ellas).

## 5. Idempotencia

| Caso | Resultado |
|---|---|
| El mismo correo reenviado, o el script que reintenta | Mismo `lote` y mismo sha256 → `duplicado` en bitácora, **ninguna fila nueva**, 200. |
| El mismo PDF en dos correos distintos | Igual: la llave es el lote, no el mensaje. |
| Mismo lote, **otro** contenido (el banco corrige) | La primera queda; la nueva va a `datafono_versiones` y avisa «versión distinta a revisar». Owner o contador eligen; nunca se pisa sola. |
| Dos pedidos a la vez con el mismo lote | `unique (lote)` + `on conflict do nothing`: gana uno, el otro es `duplicado`. |
| Reproceso con parser nuevo | Actualiza la **misma** fila desde el PDF guardado y sube `parser_version`; no crea otra. |
| Correo de otro remitente con un PDF cualquiera | No sale del buzón (lista de remitentes); si llegara, el parser lo deja en `revisar` y no suma. |

## 6. Cruce con el PoS sin romper la regla 6

### 6.1 Qué hace falta

Una función nueva de **solo lectura y solo totales** (migración aparte, **requiere firma**):

```
datafono_cruce(p_local text, p_desde date, p_hasta date)
→ jornada, turno, moneda,
  liq_bruto, liq_vouchers, liq_lotes,            -- del banco
  pos_tarjeta_crc, pos_facturas_tarjeta,         -- de pos_ndf_tickets, sumado
  propina_electronica_crc,                       -- de Propinas, sumado
  sin_leer                                       -- liquidaciones «revisar» de esa jornada
```

- `security definer`, rol chequeado **adentro**: `owner` / `manager` / `contador` y `puede_ver_local(p_local)`. A
  cualquier otro rol le devuelve cero filas.
- Devuelve **sumas por jornada y turno**: ninguna factura, mesa ni salonero.
- **No toca** las tres funciones de la 067 ni les agrega columnas. La regla 6 queda igual: el equipo lee el PoS por la
  067 sin medios de pago; gerencia, que ya tiene `pos_ndf_*`, recibe un total más.
- Guarda nueva en el gate (junto a `src/ventasSoloPos.test.ts`): la definición de las funciones de la 067 no nombra
  medios de pago, y `datafono_cruce` niega a los roles de equipo.

### 6.2 Jornada y turno de cada lote

| Corte del banco | Jornada | Turno del PoS |
|---|---|---|
| Antes de las 05:00 (visto: 00:01) | **día anterior** | noche |
| 05:00 a 18:00 (visto: 16:01) | mismo día | mañana |
| Después de las 18:00 (vistos: 22:01, 23:01) | mismo día | noche |

Es una **hipótesis con 5 días de datos** (decisión D-LIQ-4): se valida en la fase 0 contra un mes completo. La
`jornada` se calcula al ingerir y se guarda; la del PoS es la fecha Costa Rica de `fecha_registra`, con el mismo corte
de madrugada. El resumen del contador **no** usa jornada: usa la fecha del documento del banco (D-LIQ-3).

### 6.3 La cuenta del cruce

```
diferencia = liq_bruto (colones + dólares convertidos) − (pos_tarjeta_crc + propina_electronica_crc)
```

| Estado | Regla (umbral a decidir, D-LIQ-5) | Qué muestra |
|---|---|---|
| ✓ Cuadra | \|diferencia\| ≤ el mayor entre ₡500 y 0,3 % | Verde, sin texto |
| ⚠ Diferencia | fuera del umbral | Monto y signo: «el banco liquidó ₡X **más** / **menos** que PoS + propina» |
| ⏳ Falta liquidación | hay tarjeta en el PoS y ningún lote de esa jornada pasadas 36 h | «Sin liquidación del banco» |
| ❓ Sin PoS | hay lote y el PoS no tiene tarjeta ese turno | «Liquidación sin ventas con tarjeta en el PoS» |
| 📄 Sin leer | hay liquidaciones `revisar` | «N sin leer: el cruce de este día no es confiable» |

Límites honestos del cruce:

- **Por datáfono contra el PoS no hay cruce**: el PoS no sabe qué terminal cobró. Por datáfono se muestra lo liquidado
  (útil para ver un terminal que dejó de liquidar o que nadie cerró). Cruzar lote por lote pide que alguien anote el
  total de cada «cierre de lote» al cerrar caja o que el PoS propio registre el terminal: queda para el PoS propio.
- La propina electrónica declarada incluye SINPE, que no pasa por datáfono: una diferencia negativa chica en la noche
  es esperable. Se muestra como diferencia, no se esconde.
- Si la jornada tiene diferencia y la vecina la tiene igual y de signo contrario, la pantalla lo dice («se compensa
  con el día siguiente: probable cierre de lote tardío»).

### 6.4 Dólares

El PoS guarda el cobro en dólares ya convertido; el banco lo liquida en dólares. Para comparar, el cruce convierte el
lote en dólares con el tipo de cambio del turno de Propinas (`tip_sessions.exchange_rate`) y lo rotula «convertido,
referencial». En el resumen del contador los dólares van **en dólares**, en su propia fila, sin convertir.

## 7. Retenciones: la cuenta, verificada

Regla del dueño (30-nov): IVA = 6 % sobre el neto sin IVA · renta = 2 % sobre el 88 %. Son pagos a cuenta.

Lo que hace el banco, medido en las 10 filas de las 6 liquidaciones (colones y dólares):

| Concepto | Fórmula que cumple 10 de 10 | Nota |
|---|---|---|
| Retención IVA | **5,31 % del bruto**, truncado al céntimo **por voucher** | 6 % ÷ 1,13 = 5,3097 %; el banco usa 5,31 %. En una fila de 18 vouchers «6 % ÷ 1,13» exacto queda ~1,5 por debajo de lo retenido; «5,31 %» calza dentro del truncado. |
| Retención renta | **1,76 % del bruto** (2 % × 88 %), truncado por voucher | Coincide con la regla del dueño. |
| Comisión | 1,8 % del bruto, redondeada | Igual en colones y dólares en lo visto; puede variar por tipo de tarjeta: va en `datafono_tasas`. |
| Neto | bruto − comisión − ret. IVA − ret. renta | **Exacto** en las 10 filas. |

**Lo que la app hace con esto:** los totales del contador son **siempre los del banco** (lo que dice el PDF), nunca
recalculados. La app recalcula aparte para **avisar** si el banco se sale de la tasa esperada:

```
esperado      = bruto × tasa                       (sin redondear)
en tasa si:   esperado − 0,01 × vouchers − 0,01  ≤  retenido  ≤  esperado + 0,01
```

Ejemplo ficticio — fila de ₡100.000,00 en 4 vouchers:

| Concepto | Esperado | Banco (ficticio) | ¿En tasa? |
|---|---|---|---|
| Comisión 1,8 % | 1.800,00 | 1.800,00 | sí |
| Ret. IVA 5,31 % | 5.310,00 | 5.309,98 | sí (hasta 0,05 por debajo) |
| Ret. renta 1,76 % | 1.760,00 | 1.759,99 | sí |
| Neto | | 91.130,03 | identidad exacta: 100.000,00 − 1.800,00 − 5.309,98 − 1.759,99 |

Casos de borde (cada uno es una prueba, §11):

| Caso | Comportamiento |
|---|---|
| 1 voucher de ₡0,10 | Retenciones 0,00 por truncado: en tasa. |
| Fila con 0 vouchers y monto 0 | Válida; no divide por cero. |
| Vouchers = 0 y monto > 0 | `revisar` (inconsistente). |
| Retención 0 con monto > 0 (tarjeta o comercio exento) | Se guarda `ok` (la identidad del neto cumple) con aviso «fuera de tasa». |
| Retención **mayor** a la tasa | Aviso «fuera de tasa»; el total sigue siendo el del banco. |
| Neto que no cierra por 0,02 o más | `revisar`; no suma. |
| Fila negativa (devolución, contracargo) | `revisar` · «fila no prevista», hasta ver una real y definir la regla. |
| Lote en dólares | Mismas tasas; totales en dólares, aparte. |
| Lote del 31-dic con depósito el 1-ene | El mes fiscal lo define la fecha elegida en D-LIQ-3; el año del lote sale del batch, no del `ddmm`. |
| Año bisiesto | Día del año 366 válido; el `ddmm` debe coincidir. |
| Cambio de tasa | Fila nueva en `datafono_tasas` con `vigente_desde`; lo anterior se evalúa con la tasa de su fecha. |
| Mismo lote reenviado | No duplica (§5): el total del mes no cambia. |

**Para el contador (hallazgo, no es un error de la app):** el banco retiene sobre **todo** lo cobrado con tarjeta,
que incluye el 10 % de servicio y la propina voluntaria, no solo la venta gravada. Por eso la retención de IVA de un
mes no sale de «ventas del PoS × 5,31 %». La pantalla lo dice en una línea para que nadie lo persiga como diferencia.

## 8. Opciones

| | **A · Automática, patrón FE** (recomendada) | **B · Subida a mano** | **C · Script lee el texto, sin guardar el PDF** |
|---|---|---|---|
| Cómo | Script → Edge `liq-ingesta` → parser en la Edge → tablas | El contador arrastra los PDF a la pantalla; se leen en el navegador | El script convierte el PDF a texto (conversión de Drive) y manda solo texto |
| Trabajo humano | Ninguno (~6 correos por día) | ~180 PDF por mes, a mano | Ninguno |
| Si cambia el formato | Se corrige el parser y se **reprocesa** desde el original | Hay que volver a subir | Se perdió el original: hay que volver al buzón |
| Piezas nuevas | Edge + secreto + script + biblioteca de PDF en Deno | Biblioteca de PDF en el navegador | Servicio avanzado de Drive; archivos temporales en el Drive de la cuenta |
| Riesgo | Biblioteca de PDF en la Edge (se despeja en la fase 0) | Días que nadie sube: el cruce pierde sentido | Orden de columnas frágil; más permisos; sin auditoría |
| Firma | Edge, secreto y migración | Migración | Edge, secreto y migración |

**Recomendación: A.** Es el patrón que ya está en prod y probado, deja el original para auditar y no le pide nada a
nadie. **B queda como respaldo** dentro de A (botón «Subir PDF» para owner y contador, mismo parser y misma RPC) solo
si la fase 0 muestra que hace falta. C se descarta.

Descartado también: sumar un tipo de sobre a `fe-ingesta` (mezcla dos secretos de datos distintos en una función y
ata dos pases a prod) y leer montos con IA (no determinista para plata).

## 9. Fases

| Fase | Qué entra | Qué ve la gente | Firma |
|---|---|---|---|
| **0 · Prueba** (staging) | Elegir la biblioteca de PDF en Deno; parser puro con PDF **ficticio**; correr el parser contra un mes real **fuera del repo** y validar la tabla de jornada (§6.2) | Nada | No |
| **1 · Ingesta** | Migración nueva, Edge `liq-ingesta`, `liq-correo`, pantalla de control (latido, sin leer, terminales sin local) | Owner y contador: control | 🖊️ migración, Edge, secreto |
| **2 · Resumen del contador** | Pestaña «Datáfonos» en Finanzas: mes por concepto, por datáfono y moneda; exportar | Owner, manager, contador | Validación física |
| **3 · Cruce** | Función `datafono_cruce` (migración aparte) y vista por día y turno | Owner, manager, contador | 🖊️ migración + validación |
| **4 · Historia y avisos** | Carga hacia atrás (`LIQ_DESDE`), nota por diferencia («explicada»), tarjeta en Pulso | Gerencia | Según toque esquema |

**Idea para la fase 4 (31-dic, sin construir).** El resumen del mes anterior que el banco manda el día 1 (PDF de 3 a 5 páginas) trae **todos los lotes del mes en una tabla**: fecha, cuenta, comercio, terminal, lote, monto, comisión, IVA, tasa, ISR, tasa, neto y moneda. Sirve para cargar la historia de una vez y como control del total del mes contra lo leído lote por lote. El PDF ya queda guardado en `liq-pdf`, con su período en la
bitácora (`resultado = 'resumen'`).

Cada fase es un PR. La guía de uso (`docs/sop-app/`, módulo Finanzas) se escribe en el PR de la fase 2.

## 10. Permisos y pantalla mínima

| Rol | Resumen y cruce | PDF original | Terminales | Bitácora y latido |
|---|---|---|---|---|
| owner | sus locales (`puede_ver_local`) + las sin local | sí (D-LIQ-7) | alta y baja | sí |
| contador | sus locales + las sin local | sí (D-LIQ-7) | solo ver | sí |
| manager | **solo su local** | no | no | no |
| cajero y equipo | nada: ni la pestaña ni un solo total | no | no | no |

- Nadie escribe las tablas por la API: solo las RPC de la Edge (`service_role`). El owner escribe `datafono_terminales`.
- Multi-local: todo cuelga de `location_id` por terminal. Nosara entra cargando sus terminales y con una copia del
  script en su buzón (`fuente` propia); ni la Edge ni las tablas cambian.
- Los permisos se prueban con el JWT real de cada rol (regla 4), no con «Ver como».

**Pantalla — Finanzas → «Datáfonos»** (local y mes arriba):

1. **Resumen del mes** — una tabla por moneda: filas = datáfono (alias) y total; columnas = bruto · comisión ·
   retención IVA · retención renta · neto depositado · vouchers · lotes. Debajo: «Pagos a cuenta del mes: IVA ₡… ·
   renta ₡…». Aviso fijo si el mes está incompleto (sin leer, o días con tarjeta en el PoS y sin lote).
   **Exportar** (Excel con dos hojas: resumen y detalle por lote; CSV del detalle). `xlsx` ya es dependencia.
2. **Cruce** — una fila por día, que se abre por turno: banco · PoS tarjeta · propina electrónica · diferencia ·
   estado (§6.3). Filtro «solo con diferencia». Al abrir un turno, los lotes que lo componen.
3. **Control** (owner y contador) — última corrida del script (aviso si pasa de 6 h), sin leer con su motivo, versiones
   distintas y terminales sin local, con el alta ahí mismo para el owner.

## 11. Criterios de aceptación y plan de pruebas

Criterios:

1. El mismo PDF mandado 10 veces deja **una** fila y el total del mes no cambia.
2. Un PDF que no cumple alguna comprobación de §3.3 queda `revisar`, no suma y el mes se marca incompleto.
3. El total del mes por concepto coincide al céntimo con la suma de los PDF del mes (control a mano de un mes real,
   hecho por el contador, fuera del repo).
4. Un manager de un local no recibe filas de otro; un cajero o salonero recibe **cero** filas de toda tabla y función.
5. Las tres funciones de la 067 quedan byte a byte iguales y siguen sin medios de pago.
6. El cruce de un día de prueba con diferencia sembrada muestra el monto y el signo correctos.
7. Sagrados sin cambio de hash; nada de datos reales en el repo.

| Capa | Qué se prueba | Cómo |
|---|---|---|
| Parser (vitest) | Las 6 comprobaciones, descomposición del lote, números, los casos de borde de §7 | PDF y texto **ficticios**; mutación: sacar cada comprobación y ver caer su prueba |
| Tasas (vitest) | «En tasa» en los bordes (± 0,01, por voucher) | Tabla de casos |
| Sobre y Edge (vitest) | 401 sin secreto o con secreto corto, 413, 400, 422, 500 | Como `sobreFe` / `ingestaFe` |
| Script (vitest) | Remitente obligatorio, etiquetas, que no salga asunto ni remitente | Como `feCorreo.test.ts` |
| SQL (`<n>_pruebas.sql`, con ROLLBACK) | Idempotencia, carrera, versión distinta, restricciones, terminal desconocido → ok | Batería + `mutar_bateria.py` |
| Permisos | Cada rol con su JWT en `begin read only` … `rollback` | Regla 4 |
| Cruce | Jornada de madrugada, dólares, falta liquidación, sin PoS, compensación entre días | Datos sembrados en staging |
| Regla 6 | 067 intacta; `datafono_cruce` niega al equipo | Guarda en el gate |
| Privacidad | Sin remitente, terminal, cuenta ni montos reales en el repo | `privacidadRepo.test.ts` + revisión del diff |
| Pantalla | Resumen, exportar, cruce, control, por rol | `satori-verificar` en staging y validación física del dueño |

## 12. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación | ¿Firma? |
|---|---|---|---|---|
| D-LIQ-1 | Camino | A automática · B a mano · C solo texto | **A** | Sí (Edge, secreto, migración) |
| D-LIQ-2 | Función de cruce con totales de tarjeta para gerencia | Función nueva solo totales · leer `pos_ndf_tickets` desde la pantalla · no cruzar | **Función nueva**; la 067 no se toca | Sí (migración) |
| D-LIQ-3 | Fecha que define el mes del contador | Fecha de depósito del documento · jornada de la venta | **Fecha de depósito** (es la del documento del banco); confirmarlo con el contador | No |
| D-LIQ-4 | Corte de madrugada | Antes de las 05:00 va al día anterior · sin regla | **05:00**, a validar en la fase 0 | No |
| D-LIQ-5 | Umbral de «cuadra» | ₡500 o 0,3 % · ₡0 · otro | **₡500 o 0,3 %**, el mayor | No |
| D-LIQ-6 | Tasa de IVA esperada | 5,31 % (lo que hace el banco) · 6 % ÷ 1,13 exacto | **5,31 %**, y preguntarle al contador cuál es la correcta | No |
| D-LIQ-7 | Quién baja el PDF original | Owner y contador · nadie | **Owner y contador**, con enlace que vence | No |
| D-LIQ-8 | Historia | Desde el inicio del año fiscal · desde la fecha de alta | **Año fiscal en curso**, en la fase 4 | No |
| D-LIQ-9 | Qué ve el manager | Resumen y cruce de su local · solo el cruce | **Los dos**, de su local | No |

## 13. Riesgos y preguntas abiertas

- **Biblioteca de PDF en la Edge:** es la única pieza sin antecedente en el repo. Si la fase 0 no encuentra una que
  ande en Deno, el respaldo es leer el PDF en el navegador (opción B) con el mismo parser.
- **Marca de tarjeta «No definida»:** hoy no se puede separar por marca ni saber si la comisión cambia por tipo.
- **Contracargos y devoluciones:** no se vio ninguno. Entran como `revisar` hasta tener un ejemplo real.
- **Cierre de lote tardío:** si un datáfono no se cierra una noche, su lote cae al día siguiente. El cruce lo sugiere
  (§6.3) pero no lo corrige solo.
- **`local` del PoS contra `location_id`:** las tablas del PoS usan `local` y las demás `location_id`. En prod hoy
  valen lo mismo (el `local` del PoS es un `locations.id`); el cruce une por igualdad y una prueba lo cuida.
- Preguntas al contador: ¿acredita por fecha de depósito? · ¿necesita los dólares convertidos y a qué tipo de cambio?
  · ¿qué tasa de IVA considera correcta? · ¿le sirve el Excel tal como está en §10 o necesita su formato?

## Decisiones del dueño (30-nov-2026)

- D1 · Camino A automático (script del correo → Edge nueva propia); la firma de Edge, secreto y migración se pide cuando se construya · firmada por chat
- D2 · Cruce con función nueva solo de totales por día y turno, para gerencia; la 067 no se toca · firmada por chat
- D3 · El mes del contador es la fecha de depósito (a confirmar con el contador) · firmada por chat
- D4 · Corte de madrugada a las 05:00 (recomendación de la spec) · firmada por chat
- D5 · Umbral de «cuadra»: ₡500 o 0,3 %, el mayor (recomendación de la spec) · firmada por chat
- D6 · IVA esperado 5,31 % del bruto, consultado al contador · firmada por chat
- D7 · Owner y contador bajan el PDF original (recomendación de la spec) · firmada por chat
- D8 · Historia: año fiscal en curso, en la fase 4 (recomendación de la spec) · firmada por chat
- D9 · El manager ve el resumen y el cruce de su local (recomendación de la spec) · firmada por chat
- Prioridad · se construye después de ventas e inventario · firmada por chat
