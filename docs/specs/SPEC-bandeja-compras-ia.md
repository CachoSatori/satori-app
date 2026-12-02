# SPEC — Compras: una sola bandeja de pendientes + asistente de IA en lote (consolidación de Inventario)

> **2-dic-2026 · propuesta para firma de diseño. No autoriza código.** Decisión del dueño (2-dic 10:20): «bandeja de
> pendientes ordenada + asistente de IA que propone artículo, unidad y factor en lote, y yo apruebo por grupo», con
> diagnóstico previo. Ajuste del mismo día (10:25): **es una spec de consolidación**: no se suma una pantalla, se
> reemplazan varias, y el saldo de pestañas de Inventario tiene que bajar.
> Agregados del dueño (10:37) y **orden aprobado**: primero cerrar al 100 % la llegada de facturas y el costo, y ordenar la
> pantalla; después el conteo; después recetas y food cost. Esta spec cubre solo lo primero.
> Prioridades 1 (estabilizar lo que se usa a diario) y 4 (inventario y costos). Repo público: acá solo hay conteos y
> porcentajes; ningún nombre, cédula ni monto.
>
> Parte de: [SPEC-compras-stock-costos](../inventario/SPEC-compras-stock-costos.md) (F2 y F3) ·
> [SPEC-lineas-y-costos-v2](SPEC-lineas-y-costos-v2.md) · [SPEC-servicios-clasificador-211](SPEC-servicios-clasificador-211.md) ·
> [SPEC-212-nc-por-referencia](SPEC-212-nc-por-referencia.md) · pases [207](../pases/PASE-207-fe-cruce.md),
> [208](../pases/PASE-208-compras-f3.md), [209](../pases/PASE-209-fe-historico-costos.md),
> [211](../pases/PASE-211-servicios-clasificador.md), [212](../pases/PASE-212-nc-referencia.md).

## 0. Base de profundidad (bloque A)

1. **Objetivo final y métrica.** Que el dueño dedique minutos, no horas, a compras: que le llegue solo lo que de verdad
   necesita una decisión suya, ordenado por plata, y que lo resuelva por grupo. Métrica (se suma a la de altitud de
   COMPRAS en [BASE-PROFUNDIDAD](../BASE-PROFUNDIDAD.md)): **decisiones abiertas que ve el dueño al entrar** (hoy ~1 400
   repartidas en 4 lugares, §1.5) y **toques por semana** para dejarlas en cero.
2. **Lo que haría el mejor y nadie pidió.** (a) No crear artículos para lo que no se inventaría: hoy un tercio del
   catálogo son repuestos y ferretería (§1.3). (b) Arreglar las reglas antes de sumar IA: la mayor parte del ruido sale de
   reglas, no de falta de inteligencia (§1.2, §1.4). (c) Apagar las colas muertas que siguen fabricando pendientes (§1.5).
3. **Dato más crudo.** Prod en solo lectura (2-dic, ~10:30 CR): `fe_comprobantes`, `fe_lineas`, `documents`,
   `inv_linea_producto`, `inv_productos`, `inv_movimientos`, `inventory_review_task` y `fe_conciliacion` leída con el rol
   del dueño dentro de `begin read only … rollback`. Las sugerencias se midieron corriendo **el código de la app**
   (`sugerirLinea` de `src/shared/fe/sugerencias.ts`) sobre las líneas pendientes reales, no a ojo.
4. **Método.** Conteo exacto por motivo (no muestreo: son pocas); para el cruce, el grafo factura ↔ recepción reconstruido
   desde `candidatos`; para claves mal leídas, comparación posición por posición contra las claves de las FE.
5. **Qué demuestra que está bien.** Cada regla nueva (§3) trae su conteo «antes → después» recalculable con el SQL del
   anexo; P2 en staging con volumen de prod; verificador independiente en esquema y en la Edge; validación física del
   dueño una sola vez, con la entrega completa (regla del 2-dic).
6. **Causa raíz y qué más puede romperse.** §1.6.

## 1. Diagnóstico con datos (prod, solo lectura, desde el corte del 1-nov)

Universo: 235 comprobantes desde el corte (227 facturas o tiquetes), 38 emisores (8 con cédula física), 1 152 líneas de
213 facturas que cuentan para el P&L. Catálogo: 389 artículos activos; 427 reglas línea → artículo y 33 línea → cuenta.

### 1.1 Líneas de factura pendientes de asociar

Con la definición de la app (`inv_cola`: sin regla de artículo, sin regla de cuenta y sin proveedor de servicios
confirmado) hay **67 líneas pendientes = 62 artículos distintos, 13 emisores, 38 facturas**. La medición de la mañana
daba 95 porque contaba «sin movimiento de inventario»: 39 líneas ya resueltas a una **cuenta** nunca generan movimiento
y no son pendientes. De las 1 152 líneas, 1 023 (88,8 %) ya tienen movimiento, 39 van a cuenta y 21 son de proveedores de
servicios confirmados.

Qué le pasa a cada una cuando la app le arma hoy la sugerencia:

| Motivo (resultado de la cascada actual) | Líneas | % |
|---|---:|---:|
| Sugerencia **completa**: se acepta con un toque y nadie la aceptó | 44 | 65,7 % |
| Factor leído de la descripción («750 ml», «1x30») con confianza **media**: la unidad del XML es «Unid» y no lo confirma → se confirma una por una | 17 | 25,4 % |
| Falta **categoría y cuenta**: CABYS fuera de la tabla y emisor sin historial | 4 | 6,0 % |
| Solo la duda «¿o es X?» (único artículo con ese CABYS, nombre distinto) | 1 | 1,5 % |
| Falta el **factor**: artículo existente en litros y la descripción no se lee (CABYS no alimentario) | 1 | 1,5 % |
| **Total** | **67** | **100 %** |

Cortes que cruzan la tabla (no suman):

| Corte | Líneas | % |
|---|---:|---:|
| La propuesta es un **artículo nuevo** (no existe en el catálogo) | 57 | 85,1 % |
| La propuesta es un artículo que **ya existe** | 9 | 13,4 % |
| Emisor **sin vínculo** con un proveedor de la Bandeja (`fe_emisor_proveedor`) | 22 | 32,8 % |
| Líneas de un solo emisor de **ferretería**: 21 artículos «nuevos» que no son inventario | 21 | 31,3 % |
| Con duda «¿o es X?» (sola o junto al factor a confirmar) | 7 | 10,4 % |

Lectura:

- **El emisor sin vínculo no frena la asociación** (la regla se guarda por cédula del emisor, no por proveedor). Lo que
  frena es el **cruce** (§1.4). Son dos problemas distintos que hoy se ven mezclados.
- **«Las termino a mano» tiene tres causas medibles.** (1) 17 líneas donde la app leyó bien el contenido pero, por
  prudencia, no lo deja ir en bloque. (2) Nombres propuestos que hay que limpiar: 44 de 389 artículos del catálogo
  conservan el código entre corchetes, un «+» inicial o la tarifa («…-13 %») copiados de la factura, y hay 11 pares de
  nombres casi iguales. (3) Categoría vacía cuando el CABYS no está en la tabla de prefijos.
- **Dos propuestas completas eran incorrectas** en esta tanda: una por nombre proponía el mismo producto en otra
  presentación (otro tamaño de botella) con factor 1, y una por CABYS proponía otra variedad de la misma marca. La
  primera habría entrado en «Aceptar las sugeridas». La cascada compara palabras y descarta las medidas: no distingue
  presentaciones. Es exactamente el tipo de error que un lector con criterio (IA o persona) atrapa.
- **El dueño creó 436 reglas en dos días** (395 el 1-dic): ese es el costo actual en toques.

### 1.2 La cola mezcla lo previo al corte

`inv_cola` no filtra por el corte: además de los 62 artículos de arriba, muestra **472 artículos (788 líneas, 354
facturas) anteriores al corte**. El 88 % de lo que el dueño ve en «Líneas y costos» es histórico (sirve para la serie de
precios, no para operar). Ninguna pantalla lo separa.

### 1.3 Artículos que no deberían existir

142 de los 389 artículos activos (36,5 %) tienen cuenta «Mantenimiento», 17 «Limpieza», 13 «Descartables» y 9
«Servicios». Un solo emisor de ferretería acumula 126 reglas a artículo. La app solo sabe mandar a cuenta lo que
Hacienda clasifica como **servicio**; un tornillo es un bien, así que propone «artículo nuevo» cada vez. Falta el
concepto **«todo lo de este proveedor va a tal cuenta»** para bienes que son gasto.

### 1.4 Cruce de compras: qué hay «para revisar» y por qué

Estados de los 235 comprobantes: conciliadas 51 (26 solas por cédula + total + fecha, 15 por clave, 10 a mano) · en
espera de recepción 120 · FE sin recepción 5 · montos distintos 1 · servicios 7 (2 por confirmar) · notas 7 ·
anuladas 2 · rechazada 1 · **para revisar 42**.

| «Para revisar»: motivo | Ítems | % | ¿Decisión real del dueño? |
|---|---:|---:|---|
| «Posible refacturación» (otra factura del mismo emisor, total parecido, ≤ 7 días) | 23 | 54,8 % | **3** tienen total idéntico; las otras 20 son compras distintas de 5 emisores habituales. Ninguna tiene nota de crédito y Hacienda aceptó las 23 |
| Lectura de la FE: fecha de emisión con formato desconocido | 11 | 26,2 % | No: es del lector (relectura), no una decisión |
| Lectura de la FE: emisor no cargado en emisores conocidos | 4 | 9,5 % | Sí, una vez por emisor (un toque) |
| «1 recepciones posibles (o una que calza con otra factura)» | 4 | 9,5 % | **2** sí (ninguna candidata es exacta); **2** no: la recepción calza exacta y el mismo día con una factura, y la «rival» está a más de dos semanas y con diferencia de monto |
| **Total** | **42** | **100 %** | **9 reales (21 %) · 33 ruido (79 %)** |

El caso que mostró el dueño es el último renglón: dos facturas del mismo emisor «compiten» por una recepción, una con
diferencia ≈ 0 y el mismo día, la otra dentro del margen (1 % o ₡100) pero a 19 días. La regla actual exige que la
recepción sea candidata de **una sola** factura; no mira quién calza mejor.

**Lo que no se cruza y nadie mira** (no está en «para revisar», pero es el grueso):

- 125 facturas sin recepción (120 en espera + 5 vencidas) y **69 recepciones sin factura** (30 + 39 vencidas).
- De esas 69 recepciones, **39 traen una clave leída de la foto que no coincide con ninguna FE**: 18 no tienen 50
  dígitos, 5 difieren de una FE real en 1 a 6 dígitos (mala lectura) y **10 tienen una FE del mismo emisor y monto
  esperándolas**. La regla 2 (cédula + total + fecha) solo corre si la foto **no** trae clave: una clave mal leída deja
  la recepción afuera de todo.
- 12 recepciones no tienen cédula (ni leída ni por el proveedor del pago) y 8 de los 28 emisores con facturas sin pareja
  no están vinculados a un proveedor (24 facturas).
- Probando «solo monto + fecha», 17 pares factura ↔ recepción son únicos de ambos lados (11 con diferencia ≤ ₡1; 10 de
  esos a 3 días o menos). Hoy no se proponen.
- 325 recepciones anteriores al corte y 79 con FE histórica siguen listadas en la misma pantalla.

### 1.5 Inventario de pestañas y uso real

Inventario tiene hoy 10 pestañas y, adentro, varias vistas más. No hay telemetría de visitas: el uso se mide por lo
que cada una escribió en prod.

| Pestaña (vista) | Qué escribió en prod | Pendientes que muestra | Propuesta |
|---|---|---:|---|
| 🧮 Líneas y costos → Por factura | 436 reglas a artículo y 34 a cuenta en 2 días; 393 artículos | 534 artículos (62 útiles) | **Fusionar** en «Pendientes» |
| 🧮 Líneas y costos → Productos, costos, avisos de precio | 103 movimientos tocados, 50 avisos vistos, 0 costos a mano | 2 compras a confirmar | **Queda** como «Artículos y costos» |
| 🧮 Líneas y costos → fotos por confirmar | 0 líneas por foto | hasta 69 recepciones | **Esconder** (ver D8) |
| 🔗 Cruce de compras | 10 cruces a mano, 0 reclasificaciones, 0 pagos agrupados, 1 ficha de proveedor | 42 + 2 servicios | **Fusionar** en «Pendientes»; el listado pasa a «Facturas» |
| 🔗 … Notas por resolver / Saldos a favor | 1 decisión | las de la 212 | **Fusionar**: grupo «Notas» de «Pendientes» |
| 🔗 … Proveedores de servicios / fichas | 8 confirmados | 2 | **Fusionar**: grupo «Proveedores» |
| 📨 Facturas electrónicas (+ emisores) | 51 movimientos de emisores | 4 emisores | Emisores → grupo «Proveedores»; el resto **queda** como «Facturas» |
| 🧾 Revisión | 10 completadas y 139 descartadas en toda su historia | **829** (239 desde el corte) | **Esconder** y dejar de crear tareas (D7) |
| 📦 Movimientos | 74 en total, el último el 18-ago | — | **Esconder** |
| 🧂 Ingredientes | 47, sin cambios recientes | — | **Esconder** |
| 📋 Recetas | 2 recetas, 0 ingredientes de receta | — | **Esconder** |
| 🍽 Consumo · 💰 Food cost · 📊 Stock | nada (dependen de recetas y de salidas) | — | **Esconder** |

Los 4 657 movimientos del ledger nuevo son todos compras o notas que salen de FE: no hay ni una salida ni un conteo.
Stock, consumo y food cost no pueden decir nada cierto hasta que exista el conteo.

**Hoy el dueño, al entrar, tiene ~1 400 cosas «sin resolver»**: 829 de Revisión, 534 de Líneas y costos, 42 + 2 de
Cruce, hasta 69 fotos y 2 compras a confirmar. **Las que de verdad necesitan su decisión son alrededor de 30** (§6).

### 1.5 bis Llegada de facturas: qué falta para el 100 %

Todo el buzón desde junio (carga histórica incluida): **1 214 comprobantes de 55 emisores** (13 con cédula física).

| Control | Hoy | Falta |
|---|---:|---|
| Comprobantes leídos «ok» | 1 179 (97,1 %) | 35: 12 con fecha de emisión en formato desconocido · 22 de emisor no conocido o sin cédula de receptor (21 quedaron «receptor distinto») · 1 con tipo de cambio fuera de rango |
| Comprobantes con respuesta de Hacienda | 1 208 (99,5 %) | 6 sin respuesta |
| Emisores con **destino decidido** (proveedor vinculado o proveedor de servicios) | 27 de 55 (49 %) | **28 emisores, 276 facturas** (62 de 13 emisores desde el corte) |
| Proveedores de Caja con pagos en 90 días **vinculados a un emisor** | 18 de 42 (43 %) | 24 |
| Recepciones pagadas desde el corte **con su FE** | ver §1.4 | 69 sin FE; de 43 fotos con clave de 50 dígitos, 25 no tienen esa clave en la base |

La bitácora de ingesta (3 356 filas; existe desde el 30-nov, día de la carga histórica):

- **«Emisor no conocido»: 813 claves. No son pérdidas.** Las 813 están en la base: 778 hoy «ok» (pasaron solas cuando se
  confirmó el emisor), 14 «revisar» y 21 «receptor distinto». Es el rastro de la carga, no un pendiente.
- **«Sin XML»: 698 correos**, cada uno sin ningún comprobante: 597 el día de la carga histórica, 100 el 1-dic y 1 el
  2-dic. **No se puede saber desde la base si eran ruido o facturas en PDF**: la bitácora no guarda remitente ni asunto,
  y solo 5 filas traen sub-motivo (imagen u otro adjunto). Señal indirecta de que la mayoría es ruido: en régimen entra
  ~1 por día. Señal indirecta de pérdida real: las 25 fotos con clave válida sin FE y las 69 recepciones sin FE.
- **Errores: 13** (9 respuestas de Hacienda sin clave válida, 4 XML ilegibles). Sin clave no se puede saber si después
  entraron bien: son las únicas pérdidas posibles que la bitácora muestra con certeza.

### 1.5 ter Proveedores: cuatro tablas, ningún registro completo

| Tabla | Qué guarda | Filas | Qué le falta |
|---|---|---:|---|
| `suppliers` (Caja) | Nombre con el que se paga, alias, moneda, ciclo y método de pago, IBAN, contacto | 91 (64 activos) | **No tiene cédula ni razón social.** 6 pares de nombres casi iguales; 14 con alias |
| `fe_emisores_conocidos` (201) | Cédulas que la ingesta acepta | 51 | Solo dice «conocido»; no une con nadie |
| `fe_emisor_proveedor` (207) | Cédula → proveedor de Caja | 21 | Hay que cargarlo a mano; ningún proveedor tiene dos cédulas |
| `fe_emisor_servicio` (211) | Por local y cédula: es de servicios, cómo se paga, cuenta | 8 | Vive aparte del proveedor |

La razón social y el nombre comercial ya llegan en cada FE (45 de 55 emisores traen nombre comercial) y se guardan por
comprobante, no por proveedor. Resultado: el mismo proveedor aparece con un nombre en Caja, otro en el cruce y otro en
«Líneas y costos», y vincularlo es un paso manual que el dueño hizo para 21.

### 1.6 Causa raíz

1. **Tres modelos de inventario conviven** (ingredientes de mayo, Revisión de la unificación Bandeja ↔ Caja, y el ledger
   de la 208). Solo el tercero tiene datos; los otros dos siguen mostrando pestañas y fabricando pendientes.
2. **Cada migración sumó su bloque a una pantalla existente** (207 → 211 → 212) con su propio orden; ninguna pantalla
   contesta «¿qué tengo que decidir hoy?».
3. **Lo histórico y lo resuelto se muestran junto a lo pendiente** (cola sin corte; cruce con 404 recepciones viejas).
4. **Reglas de cruce pensadas para no equivocarse nunca**, sin noción de «quién calza mejor»; y dos huecos: la clave mal
   leída bloquea la regla 2, y «refacturación» se dispara con totales solo parecidos.
5. **Falta el destino «gasto por proveedor» para bienes**: sin él, la única salida es crear artículos.
6. **La cascada de sugerencias es léxica**: acierta la estructura (unidad, factor, categoría) en dos de cada tres, pero
   no limpia nombres, no distingue presentaciones y, cuando acierta leyendo el contenido, no se anima a decirlo.

Otros caminos con el mismo problema: Caja → Pendientes lee `fe_conciliacion` en cada carga (cualquier regla nueva del
cruce cambia esa línea: se prueba ahí también); `inv_compras_sincronizar` usa `conciliada` para reemplazar movimientos de
foto (hoy 0 en prod: sin efecto hasta que existan); la métrica semanal de COMPRAS cuenta «sola» por regla previa: una
regla aprobada desde una propuesta de IA cuenta como mano (correcto: hubo un toque).

## 2. Qué se construye: tres pestañas

Inventario pasa de 10 pestañas a **3 visibles**: **Pendientes · Artículos y costos · Facturas**. No se suma ninguna
pantalla: «Pendientes» **reemplaza** a Cruce de compras (bloques de decisión), Notas por resolver, Por factura, Revisión
y Emisores. Lo demás se esconde detrás de un interruptor solo del dueño; el código no se borra.

| Pestaña | Para qué | De dónde sale | Quién la ve |
|---|---|---|---|
| **Pendientes** | Lo que necesita una decisión, y nada más | `inv_cola` (desde el corte), `fe_conciliacion`, `_fe_notas`, `fe_servicios`, emisores no conocidos | owner, contador; manager su local |
| **Artículos y costos** | Catálogo, costo vigente, avisos de precio, corregir una asociación | Vistas «Productos», costos y avisos de hoy, sin cambios de lógica | owner, contador; manager su local |
| **Facturas** | Consultar: todas las FE con su estado (cruce, pago, notas) y el control de la ingesta | Listado de Cruce + «Facturas electrónicas» | owner, contador |

### 2.1 «Pendientes»

Arriba, una sola línea: **«Tenés N cosas por decidir · ₡X en facturas afectadas»**. Abajo, cuatro grupos plegables, cada
uno con su contador, ordenado por plata afectada (total de las facturas que toca, en colones; a igualdad, lo más viejo
primero). Un grupo en cero no se dibuja. Si todo está en cero: **«Estás al día.»**

| Grupo | Qué trae | Acción en lote | Uno por uno |
|---|---|---|---|
| **1 · Artículos por asociar** | Líneas sin regla **desde el corte**, agrupadas por proveedor y, adentro, por «listas» / «para mirar» | «Aceptar las N listas de este proveedor» · «Todo lo de este proveedor es gasto de…» (§3.4) · «Pedir propuesta al asistente» (§4) | Cambiar artículo, unidad, factor, nombre o cuenta |
| **2 · Cruces dudosos** | Solo competencia real (§3.1), refacturación con total idéntico (§3.2), montos distintos, recepción elegida que dejó de valer | «Cruzar las N exactas» (las que la regla nueva propone y D2 no deja ir solas) | «Es esta recepción» · «Descartar…» con nota |
| **3 · Proveedores** | Emisores no conocidos, emisores sin vínculo con proveedor de la Bandeja (solo si tienen facturas sin pareja), servicios por confirmar | «Vincular los N sugeridos» (el vínculo que sale de los cruces por clave) | Elegir proveedor · cómo se paga y cuenta |
| **4 · Notas por resolver** | Lo de la 212: por decidir, excede, sustituye, sin factura | — | Los botones de hoy |

Reglas de la bandeja:

- **Oculta lo resuelto y lo previo al corte.** Lo anterior al corte queda en «Artículos y costos → Historial de precios
  sin asociar», plegado y sin contador (sirve solo para la serie de precios; ver D6).
- **No muestra lo que es del sistema**: una FE con fecha ilegible va a «Facturas → Lectura» con un aviso al coordinador,
  no al dueño (hoy 11 ítems).
- **Deshacer.** Toda acción en lote deja arriba una franja **«Aceptaste 12 de … · Deshacer»** mientras dure la sesión, y
  queda en «Facturas → Actividad» para deshacer después. Deshacer usa los caminos de hoy (`fe_cruce_deshacer`; una regla
  se reemplaza, nunca se borra) más lo de §5.3.
- **En teléfono**: un grupo por pantalla, botones de 44 px, sin tablas anchas.
- **Textos** (voseo): «Listas para aceptar», «Para mirar», «El asistente propone», «Aceptar las 8», «Deshacer»,
  «Todo lo de este proveedor es gasto de…», «Estás al día.».

### 2.1 bis Proveedores: un solo registro (sin pestaña nueva)

El registro único es el proveedor de Caja (`suppliers`), que ya es lo que se paga. Se le suman la identidad fiscal y lo
que hoy vive en las otras tres tablas. Se edita donde ya se editan los proveedores (Caja → Proveedores) y sus
**decisiones** aparecen en el grupo 3 de «Pendientes».

- **Un nombre a la vista:** el **nombre de fantasía** (el `name` de hoy; si está vacío, el nombre comercial de la FE; si
  no hay, la razón social), y debajo, en chico, la razón social y la cédula. En listas angostas, solo el de fantasía.
- **Ficha:** identidad (razón social, nombre comercial, cédula y tipo, tomados de la FE; no se escriben a mano) · pago
  (lo de hoy, sin cambios) · compras por local (qué es: **mercadería · servicio · gasto**; cuenta; cómo se paga; ventana
  y margen del cruce; «no emite FE») · actividad (facturas, última compra, quién confirmó).
- **Se actualiza desde la FE al confirmar.** Cuando un proveedor queda unido a un emisor (por un cruce por clave, por
  «Es esta recepción», o a mano), la ficha toma de la FE más reciente: razón social, nombre comercial, cédula, tipo de
  identificación y, si el XML los trae, actividad económica, teléfono y correo del emisor **solo si el campo de Caja
  está vacío**. Nunca toca nombre de fantasía, IBAN, método ni ciclo de pago, ni a quién se notifica el pago.
  Si después llega una FE con razón social distinta para la misma cédula, se avisa y se guarda el cambio con su fecha.
- **Emisor sin proveedor:** «Crear proveedor desde la factura» (un toque, datos del XML) o «Es este» sobre una
  sugerencia. **Proveedor sin emisor:** queda como «no emite FE» o «falta vincular».
- **Duplicados:** dos proveedores que terminan con la misma cédula se **fusionan** con confirmación del dueño (uno queda
  activo con los alias del otro; los pagos viejos no se reescriben: el inactivo apunta al que quedó).

**Asignar los 28 emisores en lote.** Cada emisor llega con dos propuestas, y el dueño aprueba por montón:

1. **Con quién calza** (regla local, sin IA): el vínculo que sale de cruces por clave, nombre o alias parecido, y pares
   únicos de monto y fecha (§3.5). Los nombres de proveedores **no salen del sistema** (D4).
2. **Qué es** (asistente): mercadería, servicio o gasto, y la cuenta, mirando **lo que vende** (detalle, CABYS y unidad de
   sus líneas, sin nombre ni cédula).

Montones: «Calza con un proveedor tuyo y vende mercadería» → «Vincular los N» · «No está en tus proveedores» → «Crear
los N desde la factura» · «Es gasto o servicio» → «Confirmar los N con su cuenta» · «No es nuestro» (otra empresa,
personal) → uno por uno.

### 2.2 Qué pasa con cada pestaña actual

Ver la columna «Propuesta» de §1.5. «Esconder» = sale de la barra para todos; el dueño la vuelve a ver con el
interruptor «Ver pantallas en pausa» (Admin, solo owner, por local). Nada de esto toca tablas ni datos.

## 3. Reglas para sacar ruido sin IA

Todas se calculan en `fe_conciliacion` / `inv_cola` (lectura) y cada una dice cuánto saca con los datos de §1.

### 3.1 «Competencia real» entre recepciones

Una recepción R es la pareja **inequívoca** de la factura F si:

1. F y R son candidatas por la regla 2 de hoy (misma cédula, moneda y local; total dentro del margen; fecha en ventana), y
2. el calce es **exacto**: diferencia ≤ ₡1 (o ≤ 0,01 en otra moneda) **y** fecha de la recepción a 3 días o menos de la emisión, y
3. **ninguna otra** factura es candidata exacta de R, ni otra recepción es candidata exacta de F.

Una rival «aparente» es la que entra por margen o por ventana pero no es exacta. **Competencia real** = dos o más
candidatas exactas del mismo lado, o ninguna exacta. Lo inequívoco se cruza (solo o con un toque, D2), con método
`exacta` visible; la rival que pierde su única candidata vuelve a «en espera» o «sin recepción», sin aviso nuevo.
**Con los datos de hoy: de 4 ítems salen 2; quedan 2 reales.**

### 3.2 «Posible refacturación» solo con evidencia

Se marca solo si la otra factura del mismo emisor y local tiene **total idéntico** (≤ ₡1) a 7 días o menos **y** las
mismas líneas (mismo conjunto de llaves y cantidades), o si una de las dos referencia a la otra (212). Total «parecido»
no alcanza. **Hoy: de 23 quedan como máximo 3.**

### 3.3 La clave mal leída no bloquea

Una clave leída de la foto que no tiene 50 dígitos, o que no coincide con ninguna FE, **se ignora para el cruce** (queda
guardada): la recepción entra a la regla 2 como si no trajera clave. Si difiere en ≤ 6 posiciones de una única FE del
mismo emisor, esa FE se propone primero. **Hoy: 39 recepciones vuelven a jugar; 10 tienen una FE del mismo emisor y
monto esperándolas; con §3.1, las exactas se cruzan.**

### 3.4 «Todo lo de este proveedor es gasto de…»

Decisión por emisor y local (owner o contador), con deshacer, gemela de «proveedor de servicios» pero para **bienes**:
sus líneas van a una cuenta del P&L, no crean artículo ni movimiento. Las reglas a artículo que ya existan para ese
emisor quedan como están hasta que el dueño elija «pasar también lo anterior» (D5). **Hoy: 21 de las 67 líneas (31 %)
salen con un toque, y el catálogo deja de crecer con ferretería.**

### 3.5 Par único por monto y fecha (propuesta, nunca sola)

Si una factura y una recepción sin cédula (o de emisor sin vínculo) son pareja exacta y única de ambos lados, se
**proponen** en «Cruces dudosos → Cruzar las N exactas» con el texto «misma plata y mismo día; falta confirmar el
proveedor». Al aceptar, se ofrece guardar el vínculo emisor ↔ proveedor. **Hoy: 11 pares.**

### 3.5 bis Llegada al 100 %: definición y cómo se llega

**«100 %» son cuatro controles en cero, visibles en «Facturas → Llegada» (no en «Pendientes», salvo lo que pide una
decisión):**

| # | Control | Hoy | Cómo se llega |
|---|---|---:|---|
| L1 | Todo correo con XML termina en comprobante o con un motivo que alguien cerró | 13 errores sin cerrar | Reintento y lista «Errores de lectura» con cierre a mano (coordinador) |
| L2 | Todo comprobante queda «ok» y con local | 35 | Lector de fecha (12, relectura como en la 211) · emisores y receptores (22, lote de proveedores) · 1 a mano |
| L3 | Todo emisor tiene destino decidido | 28 emisores, 276 facturas | Lote de §2.1 bis |
| L4 | Toda recepción pagada de un proveedor que emite FE tiene su FE a los 15 días | 69 | §3.3 y §3.5; lo que quede es una factura que **no llegó al buzón**: aviso «Pedile la factura a…» por proveedor |

Para poder decir si un «sin XML» es ruido o pérdida, la ingesta empieza a guardar, por correo sin XML, el **dominio** del
remitente, si traía PDF y un asunto recortado sin números (cambio en la Edge `fe-ingesta` y en el script del buzón:
firma). Con eso L1 se completa: «correos sin XML de un dominio que sí es proveedor» = pérdida a reclamar. Hasta
entonces, L4 es el control que detecta pérdidas reales.

### 3.6 Resumen del ruido que sale

| Lugar | Hoy | Con §2 y §3 | Baja |
|---|---:|---:|---:|
| Revisión (cola muerta) | 829 | 0 | 100 % |
| Artículos por asociar (grupos) | 534 | 62 → 41 tras §3.4 | 92 % |
| Cruce «para revisar» | 42 | 9 | 79 % |
| **Total que ve el dueño** | **~1 400** | **~50** (+ hasta 11 pares para un toque) | **~96 %** |

## 4. Asistente de IA (dentro de «Pendientes», grupo 1)

No es una pantalla: es el botón **«Pedir propuesta al asistente»** del grupo «Artículos por asociar» y la columna «El
asistente propone» en cada línea. Lo que resuelve una regla no pasa por la IA.

### 4.1 Para qué sí y para qué no

| Tarea | Cascada de hoy | Asistente |
|---|---|---|
| Unidad y factor desde `UnidadMedida` | Sí (tabla) | No interviene |
| Confirmar un contenido ya leído («750 ml» con «Unid») | Lo lee, confianza media | **Confirma o discute** con el rubro del proveedor y el precio |
| Nombre limpio del artículo nuevo | Copia el detalle | **Propone el nombre** (sin código, tarifa ni basura) |
| ¿Existe ya en el catálogo? (otra presentación, otra marca, sinónimo) | Palabras iguales | **Compara con criterio** y dice por qué |
| Categoría, área y cuenta cuando el CABYS no decide | Vacío | **Propone** |
| ¿Es inventario o gasto? | Solo servicios | **Propone «gasto»** y sugiere §3.4 si el proveedor es todo gasto |

### 4.2 Qué se le manda y qué no

Por lote (un proveedor, hasta 60 líneas distintas):

- **Sí:** de cada línea, detalle, código comercial, CABYS, unidad y unidad comercial, cantidad, tarifa, moneda y **costo
  por unidad** (hace falta para juzgar el factor); la propuesta de la cascada con su porqué; el **catálogo del local**
  (identificador interno, nombre, unidad, área, categoría, cuenta) y el último costo de los candidatos; las cuentas
  activas; del proveedor, un **alias** («P07») y su historial resumido (qué categorías y cuentas se usaron con él).
- **No:** cédula ni nombre del emisor o del receptor, clave o consecutivo, totales de la factura, datos de pago, nombres
  de empleados, nada de Caja ni del PoS.

**El nombre del proveedor no se manda (D4).** Es un dato comercial cuando el emisor es una empresa, pero 8 de los 38
emisores son personas físicas: ahí el nombre es un dato personal (Ley 8968) y no hay forma barata de separar unos de
otros con certeza. El historial del proveedor da casi la misma señal que el nombre. Los detalles de línea son
descripciones de productos; si un emisor escribe datos de una persona en el detalle (raro), la Edge descarta la línea del
lote cuando el detalle parece un correo, un teléfono o una cédula, y la deja para resolver a mano.

### 4.3 Pieza técnica

- **Edge nueva `compras-asistente`** (`verify_jwt` on). Rol adentro: owner y contador; manager solo su local. La llave de
  la API de Claude es un **secreto de prod que carga el dueño** (firma); nunca en el repo, en un chat ni en un log. La Edge
  entra por merge (regla 2): su PR lleva firma.
- **Sin entrenamiento ni memoria**: cada llamada lleva todo su contexto; no se guarda nada del lado del proveedor más
  allá de su retención estándar (a confirmar en las condiciones comerciales de la API al construir; D9).
- **Modelo:** el de la línea **Sonnet** vigente al construir, fijado por identificador exacto en la configuración de la
  Edge (no «el último»). Motivo: la tarea es de criterio sobre texto corto y catálogo de ~400 filas; no necesita el modelo
  más grande. Si en P2 el acuerdo con las decisiones del dueño es ≥ 90 % también con la línea **Haiku**, se baja.
- **Salida estructurada** (uso de herramienta con esquema JSON), una entrada por línea: `destino` (`existente` · `nuevo` ·
  `gasto` · `no_se`), `producto_id`, `nombre`, `unidad`, `area`, `categoria`, `cuenta`, `factor`, `confianza` (`alta` ·
  `media` · `baja`) y `porque` (una frase para el personal).
- **Validación en la Edge antes de guardar** (lo que no pasa se descarta y la línea queda con la cascada): el
  `producto_id` existe, está activo y es de ese local; unidad, área y categoría de las listas de la 208; cuenta activa;
  factor > 0 y ≤ 100 000; el costo resultante dentro de ×3 del último del artículo si lo hay (la guarda de hoy); el nombre
  entre 2 y 120 caracteres, sin choque con otro del local; ninguna línea que no estaba en el pedido.
- **El texto de las facturas es dato, no instrucción**: el pedido lo declara y la validación no depende de que el modelo
  obedezca.
- **Guardado:** tabla `inv_ia_propuestas` (lote, línea, propuesta, modelo, versión del pedido, quién la pidió, cuándo,
  estado `propuesta` · `aceptada` · `editada` · `rechazada` · `vencida`). Vence si cambia el catálogo que usó o a los 14 días.
- **La IA nunca escribe sola.** Aprobar llama a lo mismo de hoy: `inv_producto_crear` (si es nuevo) e
  `inv_linea_resolver` (que sincroniza), o la decisión de §3.4. La regla creada guarda de dónde salió (`origen = 'ia'`,
  identificador de la propuesta); `creado_por` es la persona que aprobó.
- **Fallback sin IA.** Si la Edge falla, tarda más de 30 s, no hay llave o el interruptor está apagado, «Pendientes»
  funciona igual con la cascada actual y dice **«El asistente no está disponible. Podés seguir a mano.»** Nada depende
  de la IA para operar.
- **Freno de gasto:** tope de lotes por día y por local en la Edge (D10) y contador de tokens por lote guardado en la
  propuesta.

### 4.4 Cómo aprueba el dueño

Por proveedor, tres montones: **«Coincide con la app»** (asistente y cascada dicen lo mismo, confianza alta) →
«Aceptar las N»; **«El asistente corrige»** (difieren: se ven las dos y el porqué) → una por una o «Aceptar las del
asistente»; **«No sabe»** → a mano. Antes de aceptar un montón, la pantalla muestra la cuenta: «Se crean 6 artículos, 9
líneas van a artículos que ya existen, 3 a gasto». Deshacer por lote (§5.3).

### 4.4 bis Entender y ordenar el catálogo (los 393 artículos de hoy y los nuevos)

El mismo asistente, con la misma regla (propone → se aprueba por grupo → queda quién y con qué modelo), clasifica cada
artículo. Vive en «Artículos y costos → Ordenar catálogo»; para los nuevos, es parte de la propuesta de §4.

Por artículo propone: **tipo**, **categoría**, **subcategoría**, **¿va a inventario?**, **unidad base** y, por cada
línea de proveedor asociada, si el **factor** es coherente con la descripción (solo avisa; el factor no se cambia en
lote). También marca **posibles duplicados** («estos dos parecen el mismo») para fusionar a mano.

Taxonomía propuesta (decisión D14; la subcategoría es lista cerrada por tipo):

| Tipo | ¿Inventario? | Categorías → subcategorías (ejemplos) | Cuenta por defecto |
|---|---|---|---|
| Insumo de cocina | sí | Pescados y mariscos · Carnes y aves · Frutas y verduras · Lácteos y huevos · Secos y abarrotes · Salsas y condimentos · Congelados | alimentos |
| Bebida con alcohol | sí | Licores (por destilado) · Vinos y espumantes · Sake · Cervezas | licores · vinos · cervezas |
| Bebida sin alcohol | sí | Gaseosas y aguas · Jugos y mezcladores · Café y té | bebidas sin alcohol |
| Empaque y descartable | sí (conteo simple) | Para llevar · Servilletas y papel · Bolsas y film | descartables |
| Limpieza | a decidir (D15) | Químicos · Utensilios | limpieza |
| Mantenimiento y repuestos | **no** | Ferretería · Electricidad · Plomería · Pintura | mantenimiento |
| Oficina y otros gastos | **no** | Papelería · Decoración · Varios | servicios (provisoria) |
| Servicio | **no** | lo que hoy clasifica la 211 | la del proveedor |

En la base: tres columnas nuevas en `inv_productos` (`tipo`, `subcategoria`, `inventariable`) y sus listas; `categoria`,
`area` y `cuenta_pl` siguen como están (firma: esquema). Un artículo «no inventariable» **no se borra ni cambia sus
movimientos**: deja de aparecer en conteo, stock y costo de recetas, y sus compras se leen como gasto de su cuenta.
Aprobación por montones: «El asistente coincide con lo que ya tiene» (solo completa lo vacío) → «Aceptar los N» ·
«Propone cambiar algo» → se ve el antes y el después · «No sabe» → a mano. Deshacer por lote.

### 4.5 Costo estimado (supuestos explícitos, a confirmar)

Supuesto de precio (lista pública de la línea Sonnet a la fecha de corte de quien escribe; **a confirmar** en la página
de precios al construir): **USD 3 por millón de tokens de entrada y USD 15 de salida**; línea Haiku, USD 1 y USD 5.

| Concepto | Tokens | Sonnet | Haiku |
|---|---:|---:|---:|
| Lote típico: 60 líneas + catálogo de ~400 + instrucciones | ~17 000 entrada · ~7 000 salida | ~USD 0,16 | ~USD 0,05 |
| Puesta al día: 62 artículos desde el corte | 2 lotes | ~USD 0,30 | ~USD 0,10 |
| Histórico (472 artículos), si D6 lo pide | ~9 lotes | ~USD 1,50 | ~USD 0,50 |
| Ordenar el catálogo actual (393 artículos, una vez) | ~7 lotes: ~17 000 entrada · ~24 000 salida en total | ~USD 0,45 | ~USD 0,15 |
| Tipo y cuenta de los 28 emisores sin destino (una vez) | 1 a 2 lotes | ~USD 0,10 | ~USD 0,03 |
| **Mes normal** (~1 150 líneas, ~89 % ya con regla → 100 a 150 artículos nuevos) | 3 a 6 lotes | **< USD 1** | < USD 0,30 |

Con el catálogo en caché del lado de la API, la entrada repetida baja. Aun multiplicando por 10, el costo es
irrelevante frente al tiempo del dueño; el riesgo a cuidar no es el gasto sino el error (§7).

## 5. Permisos, multi-local y trazabilidad

### 5.1 Roles

| Acción | owner | contador | manager (su local) |
|---|---|---|---|
| Ver «Pendientes» | todo | todo | su local, sin saldos a favor |
| Aceptar artículos (uno o en lote) | sí | sí | sí (como hoy) |
| «Todo lo de este proveedor es gasto de…» | sí | sí | no (lo ve) |
| Cruzar exactas / elegir recepción / descartar | sí | sí | sí (como hoy) |
| Vincular emisor ↔ proveedor, emisor conocido | sí | no (como hoy) | no |
| Notas por resolver | sí | sí | no (como hoy) |
| Pedir propuesta al asistente | sí | sí | D3 |
| Interruptores (asistente, auto-cruce, pantallas en pausa) | sí | no | no |

Todo se valida en la base (42501), no en la pantalla. Cajero y demás roles: nada.

### 5.2 Multi-local

Todo por `location_id`: contadores, orden, lotes, interruptores, tope del asistente y catálogo que se manda (solo el del
local). El dueño ve un selector «Todos / local»; con «Todos», cada grupo abre por local. Nada asume un solo local.

### 5.3 Trazabilidad y deshacer

- Cada acción en lote tiene un identificador de lote; las reglas y cruces que creó lo llevan.
- «Deshacer lote»: las reglas vuelven a la anterior (o a ninguna) por el camino de `inv_linea_resolver`; un artículo
  creado por el lote y sin otra regla ni movimiento queda inactivo (no se borra); un cruce se deshace con
  `fe_cruce_deshacer`. Si algo del lote ya fue tocado después, se deshace el resto y se dice cuál quedó.
- De cada propuesta de IA aceptada queda: modelo exacto, versión del pedido, qué propuso, qué se aprobó (igual o
  editado), quién y cuándo.

## 6. Plan en PRs chicos

Regla del 2-dic: cada pieza entra **oculta detrás de un interruptor solo owner**; el dueño valida una vez la entrega
completa; plata y esquema, firma por pieza. P2 obligatorio (medición en staging con volumen de prod) en cada pieza de
función. Máximo 3 rondas por PR.

| # | Pieza | Toca | Firma | P2 y aceptación |
|---|---|---|---|---|
| 0 | Esta spec y decisiones D1–D18 | docs | diseño | — |
| 1 | **Pestañas**: interruptor «pantallas en pausa»; se esconden Stock, Revisión, Ingredientes, Recetas, Consumo, Food cost, Movimientos | pantalla | OK | Recorrido por rol (`satori-verificar`); ninguna ruta rota |
| 2 | **Cola desde el corte**: `inv_cola` separa pendientes de histórico | esquema (función) | firma | Mismos grupos que el SQL del anexo: 62 y 472; tiempo ≤ el de hoy |
| 3 | **Reglas del cruce** §3.1, §3.2, §3.3 en `fe_conciliacion`, con método `exacta` y auto-cruce apagado por defecto | esquema (función) | firma | Batería de la 207/212 verde + casos nuevos con mutación; con datos de prod: «para revisar» 42 → ≤ 12; ninguna conciliada de hoy cambia de pareja; Caja → Pendientes igual |
| 4 | **Gasto por proveedor** §3.4: tabla y funciones (confirmar, deshacer) | esquema | firma | 21 líneas salen con un toque en staging; deshacer devuelve el estado exacto |
| 5 | **Pantalla «Pendientes»** (4 grupos, orden por plata, lotes con deshacer) leyendo lo de 2–4, detrás del interruptor | pantalla | OK | Contadores = SQL del anexo; carga ≤ 2 s con volumen de prod ×3; teléfono |
| 6 | **Asistente**: tabla `inv_ia_propuestas`, Edge `compras-asistente`, secreto | esquema + Edge + secreto | firma (tres) | Sobre las 436 reglas que el dueño ya decidió (a ciegas): acuerdo ≥ 90 % en destino y artículo, ≥ 95 % en factor; 0 propuestas inválidas guardadas; costo por lote medido |
| 7 | **Asistente en «Pendientes»** (montones, aprobar por grupo, fallback) | pantalla | OK | Con la Edge apagada todo funciona; deshacer por lote |
| 5b | **Proveedor único**: columnas de identidad en `suppliers`, actualización desde la FE, fusión de duplicados, lote de emisores (parte sin IA) | esquema (toca la tabla de Caja) | firma | Ningún pago ni pendiente de Caja cambia (prueba de contrato); los 21 vínculos de hoy quedan iguales; 28 emisores con propuesta de calce |
| 5c | **Llegada**: controles L1–L4 en «Facturas», relectura de fechas, y remitente/adjuntos en la bitácora de «sin XML» | Edge `fe-ingesta` + script del buzón | firma | L2: 35 → ≤ 1; cada «sin XML» nuevo con dominio y tipo de adjunto |
| 7b | **Catálogo**: columnas `tipo`, `subcategoria`, `inventariable`; «Ordenar catálogo» con el asistente | esquema + pantalla | firma | 393 artículos con tipo; sobre una muestra de 60 revisada por el dueño, acuerdo ≥ 90 % |
| 8 | **Entrega**: «Pendientes», «Artículos y costos» y «Facturas» visibles; se retiran de la barra Cruce, Líneas y costos y Facturas electrónicas; guía 6.x de Inventario | pantalla + guía | **validación física del dueño (una vez)** | Criterios de abajo |

Las piezas 2, 3 y 4 no dependen de la IA y ya sacan ~96 % del ruido: si el asistente se atrasa, la entrega 8 puede salir
sin 6 y 7 (D11).

Orden (aprobado por el dueño): **1 → 2 → 3 → 4 → 5 → 5b → 5c → 8** (llegada, costo y pantalla, sin IA) · después
**6 → 7 → 7b** (asistente) · conteo, recetas y food cost quedan para specs siguientes y sus pestañas siguen en pausa.

**Criterios de aceptación de la entrega completa (medibles):**

1. Pestañas visibles para el dueño en Inventario: **3** (hoy 10).
2. Decisiones abiertas al entrar, con los datos del 2-dic: **≤ 60** (hoy ~1 400; −96 %).
3. «Para revisar» del cruce: **≤ 12** (hoy 42; −70 % o más) y **0** casos «exacta el mismo día marcada para revisar».
4. Líneas del mes asociadas sin escribir nada (aceptadas en lote tal cual): **≥ 80 %** de las que llegan sin regla.
5. Tiempo del dueño: **≤ 15 minutos por semana** para dejar «Pendientes» en cero, medido en la validación física y las
   dos semanas siguientes (cronómetro del dueño; referencia de hoy: 436 reglas a mano en dos días).
6. Artículos nuevos de ferretería o repuestos creados después de la entrega: **0**.
7. Métrica semanal de COMPRAS (BASE-PROFUNDIDAD) sin retroceso, y la de notas (212) igual.
8. Error del asistente: propuestas aceptadas en lote que después se corrigen **≤ 2 %** en el primer mes.

9. Llegada: L1, L2 y L3 en **0**; L4 solo con facturas que de verdad no llegaron, cada una con su aviso por proveedor.
10. Proveedores: **0** emisores con facturas desde el corte sin proveedor o destino; **0** pares de proveedores activos
    con la misma cédula; el mismo nombre en Caja, Pendientes y Facturas.
11. Catálogo: **100 %** de los artículos activos con tipo y «va / no va a inventario» aprobados por una persona.

## 7. Riesgos y vuelta atrás

| Riesgo | Cómo se cuida | Vuelta atrás |
|---|---|---|
| Un auto-cruce exacto equivocado esconde una factura sin pagar | Solo exactas y sin rival exacta; arranca como «un toque» (D2); se ve el método y se deshace; no mueve plata | Interruptor apagado: vuelve a calcularse como hoy (el cruce automático no se guarda) |
| El asistente asocia a un artículo equivocado y contamina el costo | Validación, guarda ×3, nunca solo, aprobación por montón con la cuenta a la vista, deshacer por lote | Deshacer lote; interruptor apagado |
| Datos personales hacia la API | Sin nombres ni cédulas; filtro de detalle; alias de proveedor | Interruptor apagado; el secreto se borra |
| Texto de una factura que intenta dar órdenes al modelo | El pedido lo trata como dato; salida con esquema; validación en la Edge | — |
| Esconder Revisión deja 829 tareas sin cerrar | No se borran; D7 decide si se dejan de crear | Interruptor «pantallas en pausa» |
| `fe_conciliacion` más lenta (se llama en cada carga de Caja → Pendientes) | P2 con ×3 y ×6 como en la 207; la similitud de claves solo sobre recepciones sin pareja | Migración de vuelta atrás con el cuerpo de la 212 |
| «Gasto por proveedor» saca del costo algo que sí era inventario | Lo decide owner o contador; no toca reglas viejas salvo que se pida; deshacer | Deshacer la decisión del emisor |

No toca: sagrados, Caja (`documents`, `cash_movements`), pagos, P&L ya cerrado, la Edge `fe-ingesta`. Nada de esto mueve
plata ni marca pagado.

## 8. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| **D1** | Pestañas visibles de Inventario | (a) 3: Pendientes · Artículos y costos · Facturas · (b) 4, dejando Cruce aparte · (c) como hoy + Pendientes | **(a)** |
| **D2** | Lo exacto y sin rival exacta (§3.1) | (a) se cruza **solo** · (b) «Cruzar las N exactas» con **un toque** las primeras 4 semanas y después solo si no hubo ningún deshacer · (c) siempre un toque | **(b)** |
| **D3** | ¿El manager puede pedir propuesta al asistente? | (a) no, solo owner y contador · (b) sí, en su local | **(a)** al arrancar |
| **D4** | ¿Se manda el nombre del proveedor a la IA? | (a) no: alias + historial · (b) sí, solo cédulas jurídicas · (c) sí, todos | **(a)** (8 de 38 emisores son personas físicas) |
| **D5** | «Gasto por proveedor»: ¿qué pasa con los artículos de ferretería ya creados (142)? | (a) quedan; solo lo nuevo va a gasto · (b) al confirmar, se ofrece pasar también lo anterior y dejar esos artículos inactivos · (c) se pasan todos solos | **(b)** (firma: cambia qué cuenta como costo de inventario) |
| **D6** | Los 472 artículos anteriores al corte sin asociar | (a) fuera de «Pendientes», plegados en «Historial de precios» · (b) además, pasarlos por el asistente una vez (~USD 1,50) para completar la serie · (c) siguen en la cola | **(a)**; (b) cuando el asistente esté medido |
| **D7** | Revisión (829 pendientes, 10 completadas en su historia) | (a) esconder y **dejar de crear tareas** desde Caja · (b) esconder y seguir creando · (c) dejarla | **(a)** (firma: toca el camino Caja → inventario) |
| **D8** | Fotos por confirmar (0 usos; hasta 69 recepciones sin FE) | (a) fuera de «Pendientes» hasta que §3.3 y §3.5 muestren cuántas quedan de verdad · (b) grupo propio ya | **(a)** |
| **D9** | Proveedor y llave de la IA | (a) API de Claude, cuenta de la empresa, llave como secreto de prod que cargás vos · (b) no usar IA por ahora | **(a)**, con las condiciones de retención leídas antes de la firma |
| **D10** | Tope del asistente | (a) 20 lotes por día y por local · (b) sin tope · (c) otro | **(a)** (~USD 3 por día como máximo teórico) |
| **D11** | Orden de entrega | (a) reglas y bandeja primero (piezas 1–5 y 8), asistente después (6–7) · (b) todo junto | **(a)**: el 96 % del ruido sale sin IA |
| **D12** | Margen de «exacta» | (a) ≤ ₡1 y ≤ 3 días · (b) ≤ ₡1 y mismo día · (c) ≤ ₡10 y ≤ 3 días | **(a)** |
| **D13** | Registro único de proveedor | (a) `suppliers` es el registro; se le suma la identidad fiscal y se llena desde la FE · (b) tabla nueva de proveedores y migrar Caja · (c) dejar las cuatro tablas y unirlas solo en pantalla | **(a)** (firma: toca la tabla de Caja; no cambia pagos) |
| **D14** | Taxonomía de artículos (§4.4 bis) | (a) la tabla propuesta: 8 tipos, subcategoría cerrada · (b) solo tipo y «va a inventario», sin subcategoría · (c) otra | **(a)**; las subcategorías se ajustan con el primer lote a la vista |
| **D15** | ¿Limpieza se inventaría? | (a) no: gasto por cuenta · (b) sí, conteo simple mensual | **(a)** hasta que exista el conteo |
| **D16** | Qué muestra el nombre del proveedor | (a) fantasía, y debajo razón social y cédula · (b) razón social primero | **(a)** |
| **D17** | Datos de contacto que trae la FE (teléfono, correo del emisor) | (a) se copian solo si el campo de Caja está vacío · (b) nunca se copian · (c) siempre pisan | **(a)**; lo de pago no se toca nunca |
| **D18** | Guardar dominio del remitente y tipo de adjunto de los correos sin XML | (a) sí (solo dominio, sin dirección completa) · (b) no | **(a)**: sin eso no se puede probar el 100 % |

## 9. Qué NO se verificó y decisiones propias de quien escribe

- **No verificado (agregados):** si los 698 correos «sin XML» eran facturas (la base no guarda de quién eran); qué campos de contacto trae cada XML (la tabla solo guarda nombre, nombre comercial, cédula y tipo: el resto hay que releerlo del XML guardado); la taxonomía no se probó contra el catálogo. El conteo «emisores sin destino» da 28 emisores y 276 facturas con la definición «sin vínculo activo ni decisión de servicios» (la medición previa daba 257).
- **No verificado:** el diagnóstico es una foto del 2-dic ~10:30 CR; los números se mueven con cada factura. La cascada
  se corrió con el catálogo recortado a los artículos con palabras en común con las líneas pendientes y con el historial
  por proveedor resumido (categoría, área, cuenta): un artículo de nombre parecido fuera de ese recorte podría cambiar
  alguna fila de §1.1. «Mismas líneas» de §3.2 no se midió (se da la cota: como máximo 3). El acuerdo del asistente
  (pieza 6) es una meta, no una medición: no se llamó a ninguna API. Precios de la API: supuesto, a confirmar. No hay
  telemetría de visitas por pestaña: el «uso» es lo escrito en la base.
- **Decisiones propias:** contar pendientes con la definición de `inv_cola` (67) y no «sin movimiento» (95) · proponer
  «gasto por proveedor» (§3.4), que el pedido no traía · dejar el asistente como última pieza y opcional para la entrega ·
  no mandar nombres de proveedor · no reservar número de migración (próximo libre según ESTADO: 214; se reserva al
  construir cada pieza).
- **Método de lectura de prod:** `fe_conciliacion` exige rol; se leyó con el rol del dueño dentro de una transacción de
  solo lectura descartada (regla 4 de ESTADO). No se escribió nada.

## Anexo — SQL de solo lectura para recalcular

Pendientes por definición de la app, separados por el corte (resultado del 2-dic: 67 líneas / 62 grupos desde el corte;
788 / 472 antes):

```sql
begin read only;
with lin as (
  select c.id cid, c.location_id loc, c.emisor_cedula prov,
         public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) llave,
         public.fe_clase_linea(l.cabys, l.unidad) clase,
         coalesce(c.fecha_emision, fc.recibido_en) >= public.fe_corte_historico() as desde_corte
    from public.fe_comprobantes_pl c
    join public.fe_comprobantes fc on fc.id = c.id
    join public.fe_lineas l on l.comprobante_id = c.id
   where c.tipo in ('factura', 'tiquete', 'factura_compra') and c.emisor_cedula is not null
)
select desde_corte, count(*) lineas, count(distinct (loc, prov, llave)) grupos,
       count(distinct prov) emisores, count(distinct cid) facturas
  from lin
 where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lin.loc and r.proveedor = lin.prov and r.llave = lin.llave)
   and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lin.loc and r.proveedor = lin.prov and r.llave = lin.llave)
   and not (lin.clase is not null and exists (select 1 from public.fe_emisor_servicio e
                                               where e.vigente and e.es_servicio and e.location_id = lin.loc and e.cedula = lin.prov))
 group by desde_corte;
rollback;
```

«Para revisar» por motivo (con un usuario owner o contador; `fe_conciliacion` valida el rol):

```sql
begin read only;
with c as (select x from jsonb_array_elements(public.fe_conciliacion(null, 120) -> 'comprobantes') x)
select case when x ->> 'motivo' like '%recepciones posibles%' then 'recepciones posibles'
            when x ->> 'motivo' like 'posible refact%' then 'refacturación'
            when x ->> 'motivo' like 'lectura%' then 'lectura de la FE'
            else coalesce(left(x ->> 'motivo', 40), '-') end as motivo, count(*)
  from c where x ->> 'estado' = 'para_revisar' group by 1 order by 2 desc;
rollback;
```
