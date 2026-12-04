# SPEC — Contenido por unidad: de «1 botella» a ml y g (base para recetas y food cost)

> **3-dic-2026 · diseño FIRMADO por el dueño (D1–D8, opción recomendada en las ocho; por chat, 3-dic). No autoriza
> todavía la migración: la 219 lleva su propia firma.** **3-dic (tarde): el dueño decidió D6-bis, D9 y D10 (§9) y la
> entrega G-025 del auditor externo ya se contrastó contra el código (hallazgos 310–314; qué se toma, en §9.1).**
> Base: `main` `f5a4423` (ledger prod
> y staging 218). Prioridad 4 (recetas, inventario y costos), dentro del orden aprobado el 2-dic: llegada, costo y
> pantalla primero; **nada de pestañas nuevas** (meta: Pendientes · Artículos y costos · Facturas).
> Repo público: acá solo hay conteos y porcentajes; ningún nombre de proveedor, artículo real, cédula ni monto. Todos
> los ejemplos son ficticios.
>
> Parte de: [SPEC-bandeja-compras-ia](SPEC-bandeja-compras-ia.md) (§2 pestañas, §4.4 bis catálogo) ·
> [SPEC-lineas-y-costos-v2](SPEC-lineas-y-costos-v2.md) (D3: «el contenido en g o litro, solo cuando la receta lo pida») ·
> [SPEC-recetario-interactivo](SPEC-recetario-interactivo.md) (§2 `inv_insumo_producto`, §7 costo vivo) · migraciones 208,
> 210 y 218 · `src/shared/fe/{contenidoDelDetalle,sugerencias,conversiones}.ts`.

## 0. Base de profundidad (bloque A)

1. **Objetivo final y métrica.** Que el costo de una receta salga solo de las facturas: cada artículo de comida y bebida
   tiene que poder decir «cuánto cuesta 1 ml / 1 g / 1 unidad». Métrica de resultado (se mide cada semana, solo lectura):
   **% del monto comprado en los últimos 30 días, en categorías de receta, que tiene costo por unidad base** (hoy: lo que
   se compra en artículos de g, litro o galón; el resto, 0). Segunda: **asociaciones a otro artículo que entraron sin que
   nadie las mirara** (meta: 0).
2. **Lo que haría el mejor y nadie pidió.** (a) No convertir artículos: «pasar el vino de ud a litro» cambia stock y
   costos ya registrados; el contenido se **agrega al lado** y lo viejo no se toca. (b) Aceptar que para muchos artículos
   la respuesta correcta es «se usa por unidad» (un limón, un huevo): un toque, sin número. (c) Leer también la **unidad
   comercial**, que en prod a veces trae el contenido y hoy no se lee (§1.4). (d) Decir de entrada que el lector **no
   alcanza**: en vinos y licores el detalle casi nunca dice el contenido (§1.3); ahí la ayuda son las presentaciones
   habituales a un toque, no más regex.
3. **Dato más crudo.** Prod en solo lectura (3-dic ~09:45 CR, ref verificado, ledger 218, `begin read only … rollback`):
   `inv_productos`, `inv_linea_producto`, `inv_movimientos`, `fe_lineas`. Solo agregados.
4. **Método.** Conteo exacto (son cientos, no hace falta muestreo). El «contenido legible» se midió con una **expresión
   regular en SQL que aproxima** a `contenidoDelDetalle` (número + kg, g, lb, oz, gal, L, cl, ml, cc); no se corrió la
   función real sobre prod. La pieza 1 la mide con la función y corrige estos números (§9).
5. **Qué demuestra que está bien.** Fixtures ficticios con mutación en la lógica pura; batería SQL con mutaciones y
   P2 (volumen de prod ×3) en la migración; prueba de contrato «`inv_costos` devuelve lo mismo que antes en todo lo que
   ya devolvía»; verificador independiente en esquema; una validación física del dueño con la entrega completa.
6. **Causa raíz y qué más puede romperse.** §1.5.

## 1. Diagnóstico con datos (prod, 3-dic, solo conteos)

### 1.1 El catálogo

407 artículos, **269 activos**, todos en un local (hay 2 locales; el segundo todavía no compra por la app).

| Unidad de stock (activos) | Artículos | ¿Se sabe el contenido? |
|---|---|---|
| g | 78 | sí: es la base |
| litro | 19 | sí: 1 litro = 1 000 ml |
| galón | 10 | sí: 1 galón = 3 785 ml (tabla única de `conversiones.ts`) |
| **ud** | **138** | **no** |
| **botella** | **19** | **no** |
| **paquete** | **5** | **no** |
| cubeta · orden | 0 | — |

**107 artículos «de medida»** ya tienen base sin preguntar nada. **162 «de conteo»** no dicen cuánto traen.

### 1.2 Los 162 de conteo, por categoría

**Medido con la función real** (pieza 1, 3-dic ~15:30 CR, prod en solo lectura, `scripts/contenido/`; entre paréntesis, la
aproximación por expresión regular de la mañana). «Legible» = una lectura que vale para el artículo: contenido en g o ml
por unidad de stock (con el factor de la regla; si el cociente no da una pieza, se descarta, §3.1).

| Categoría | De conteo | Legible en su última FE | En alguna FE | En el nombre del artículo | Solo empaque | Propuesta (90 días): alta · media · baja |
|---|---|---|---|---|---|---|
| Alimentos | 73 | 17 (28) | 18 (29) | 18 (29) | 5 (9) | 1 · 18 · 54 |
| Bebidas sin alcohol | 11 | 2 (8) | 3 (8) | 6 (7) | 0 (0) | 2 · 5 · 4 |
| Cervezas | 11 | 6 (7) | 6 (7) | 7 (9) | 0 (0) | 0 · 8 · 3 |
| Licores | 6 | 0 (1) | 0 (1) | 1 (1) | 0 (0) | 0 · 1 · 5 |
| Vinos | 11 | 3 (3) | 3 (3) | 3 (3) | 0 (0) | 0 · 3 · 8 |
| **Subtotal recetas** | **112** | **28 (47)** | **30 (48)** | **35 (49)** | **5 (9)** | **3 · 35 · 74** |
| Insumos | 50 | 0 (4) | 0 (4) | 3 (3) | 12 (19) | 0 · 3 · 47 |
| **Total** | **162** | **28 (51)** | **30 (52)** | **38 (52)** | **17 (28)** | **3 · 38 · 121** |

- 157 de los 162 tienen al menos una compra vigente por FE; 5 no tienen ninguna (igual que la aproximación).
- En 147 de esos 157 la última FE vino en «Unid»; en 113 el factor usado fue 1 (de la mañana; no re-medido).
- 9 artículos tienen más de un proveedor y 3 más de un factor (de la mañana): casi siempre hay **una sola presentación por artículo**.
- **Por qué baja tanto contra la aproximación:** **26 reglas** de artículos de conteo dicen un contenido que, con su factor,
  no da una pieza (p. ej. «× 24» con factor 1 hacia ud: la unidad de stock es la caja entera; o factor 24 con un detalle
  que solo dice la pieza). La regex las contaba como legibles; la función las descarta con su porqué (§3.1) y quedan
  como candidatas a «revisar factor».
- **Lectura honesta:** la propuesta pre-llena **38 de los 112 de receta (34 %)**, no ~43 %; solo **3 en alta**. Los otros
  74 son frutas y verduras por unidad, botellas cuyo detalle no dice el tamaño (licores: 0 de 6 en las facturas) y esas
  26 reglas: ahí la ayuda son los botones habituales (D4) y «Se usa por unidad».

### 1.3 Las reglas vigentes

296 reglas vigentes (todas sobre artículos activos). **142 con factor 1:** 118 hacia ud · 10 hacia botella · 4 hacia
paquete · 6 hacia galón · 3 hacia litro · 1 hacia g. (El pedido traía ~110; la diferencia está en las de «Unid»/«Un»
→ ud, 107 acá. Botella y galón coinciden.)

- El factor 1 hacia ud, botella o paquete **no está mal**: 1 unidad de la factura = 1 unidad de stock. Lo que falta es
  el contenido, no otro factor.
- El factor 1 hacia **litro, galón o g (10 reglas)** sí es para mirar: «1 Unid = 1 litro» puede ser cierto o no, y
  «1 Unid = 1 g» casi seguro no. Salen en la lista de §4 como «revisar factor» y se corrigen por el camino de hoy
  (Líneas y costos); esta spec no cambia factores.
- En **119** reglas (113 por regex) el detalle **y** el nombre del artículo dicen un contenido: **2 se contradicen** por más
  de 1 % (igual que la aproximación).
- **8 reglas** (4 fuera de insumos; la aproximación decía 11 y 8) no comparten ninguna palabra entre el detalle y el nombre
  (con `palabras`, la misma de `similitud`; la mañana usó prefijos de 4 letras).
- **Aviso de nombre, medido sobre las 296 reglas** (la última línea de cada una): umbral 0,2 → 9 avisos · 0,3 / 0,34 /
  0,4 → 12 (4,1 %) · 0,45 / **0,5 → 14 (4,7 %)** · 0,6 → 19 (6,4 %). **Umbral fijado: 0,5** (el más alto con ≤ 5 %; es el
  mismo «se parece» que `UMBRAL_CABYS_BLOQUE`).
- **Guarda de contenido sobre las mismas 296 reglas:** 6 avisos (2,0 %). Con el aviso de nombre a 0,5, **18 reglas con
  algún aviso (6,1 %)**: la pieza 2 mide su tope de 5 % sobre las propuestas de 30 días, no sobre las reglas, pero es el
  riesgo a mirar.

### 1.4 La unidad comercial trae contenido y hoy no se lee

**Medido con la función (pieza 1): 28 reglas** (21 por regex) con contenido legible en la unidad comercial; en **13** el
detalle no lo dice (2 por regex). Aproximación de la mañana: en 21 reglas vigentes la unidad comercial trae el contenido pegado (con una forma como «ud 250gr», «pq 2kg», «cj 48ud/50gr»; ejemplos ficticios);
en 2 de ellas el detalle no lo dice. `contenidoDelDetalle` usa la unidad comercial solo como pista (CJ, BOT, LB) y no
lee ese texto. Es poco volumen, pero es lectura gratis y de buena calidad (lo escribió el proveedor como unidad).

### 1.5 Volumen (para P2)

`fe_lineas` 5 864 · últimos 30 días 1 154 líneas, **747 en «Unid»/«Un» (65 %)** · `inv_movimientos` 4 789 (4 355
vigentes) · últimos 30 días 821 vigentes, **396 sobre artículos de conteo (48 %)**.

### 1.6 Causa raíz

1. **El modelo tiene una sola unidad.** `inv_productos.unidad` mezcla dos cosas: cómo se cuenta el stock (botella) y en
   qué se mide el uso (ml). Para g, litro y galón coinciden; para ud, botella y paquete, no, y no hay dónde escribirlo.
2. **La guarda de presentación compara textos.** `otraPresentacion` (AUD-286) contrasta el detalle contra el **nombre**
   del artículo. Si el nombre no dice el contenido (110 de los 162 de conteo), no hay guarda. Y solo corre en «Por
   factura»: una asociación elegida a mano en otro camino no la pasa.
3. **Las dos asociaciones equivocadas** (ficticias acá: café molido de 1 kg asociado a un artículo de cápsulas; un ron
   asociado a un licor de coco) son dos fallas distintas. La primera la frena una guarda de contenido (g contra
   unidades). La segunda **no**: las dos botellas traen lo mismo; solo la frena el aviso de nombre. Hacen falta las dos.
4. **Otros caminos con el mismo problema:** la confirmación de fotos (`inv_foto_confirmar`) asocia sin ninguna de las
   dos guardas; el asistente de IA de la spec de la bandeja (pieza 6) propondría artículo sin ellas; el recetario
   (Fase 2) iba a pedir el contenido insumo por insumo, a mano, sin sugerencia.

## 2. Modelo

### 2.1 Tres datos por artículo

| Dato | Qué es | Dónde vive | Cambia |
|---|---|---|---|
| **Unidad de stock** | Cómo se compra, se cuenta y se costea hoy | `inv_productos.unidad` (la de hoy, **sin cambios**) | no |
| **Unidad base** | En qué se mide el uso en una receta: `g`, `ml` o `ud` | `inv_productos.unidad_base` (nueva) | — |
| **Contenido** | Cuántas unidades base trae **una** unidad de stock | `inv_productos.contenido_base` (nueva) | — |

Ejemplos ficticios: «Aceite de sésamo» botella → ml, 500 · «Sake de mesa» botella → ml, 1 800 · «Alga para rollos»
paquete → ud, 50 · «Limón» ud → ud, 1 · «Arroz» g → g, 1 · «Salsa de soya» galón → ml, 3 785.

Reglas del modelo:

- **Artículos de medida (g, litro, galón):** base y contenido son fijos (g → g, 1 · litro → ml, 1 000 · galón → ml,
  3 785) y los pone la migración; no se preguntan ni se editan. Una sola tabla de conversión: la de `conversiones.ts`,
  con su gemela SQL mínima (`_inv_base_de_unidad`) y prueba de contrato entre las dos.
- **Artículos de conteo (ud, botella, paquete, cubeta, orden):** arrancan **sin** contenido. Se completa una vez por
  artículo (§4). «Se usa por unidad» = base `ud`, contenido 1 (para `paquete`, cuántas unidades trae).
- **«No va en recetas»:** un artículo de conteo puede marcarse así (servilletas, repuestos): sale de la lista y no
  bloquea ninguna métrica. Es un estado del contenido, no borra ni desactiva nada. Cuando exista `inventariable`
  (pieza 7b de la bandeja), los no inventariables nacen en este estado.
- **Un contenido por artículo.** Si llega otra presentación (botella de 1 L de un artículo de 750 ml), **es otro
  artículo**: lo frena la guarda de §3.3. No hay «contenido por compra»: mantendría el costo por ml correcto, pero
  rompería el conteo (una botella contada no sabría de qué tamaño es).
- **Mezcla de presentaciones (hallazgo 311; decisión D9 del dueño, 3-dic): no se hace nada.** Si en los 90 días del
  costo de referencia un artículo recibió compras de más de una presentación (13 candidatos en prod), el costo por
  unidad base se calcula igual que para cualquier otro (§2.3): sin marca de mezcla y sin `null`. Es una decisión
  consciente: el riesgo queda escrito en §8 y se mide en §7.
- **Multi-local:** `inv_productos` ya es por local, así que el contenido también. Al abrir el segundo local, la lista
  de §4 le propone a cada artículo nuevo el contenido del artículo de igual nombre del otro local, como una fuente más
  (nunca se copia solo).
- **Quién, cuándo y de dónde:** `contenido_origen` (`medida` · `factura` · `nombre` · `habitual` · `manual` ·
  `no_aplica`), `contenido_por`, `contenido_en`, y una bitácora de solo inserción con el antes y el después.

### 2.2 Lo que no se rompe

- `inv_movimientos` no se toca: cantidades y costos siguen en la unidad de stock. El stock y el costo de referencia
  (promedio 90 días → último → manual) dan **exactamente** lo mismo que hoy.
- `inv_linea_producto.factor` no cambia de significado: unidades de **stock** por unidad de la factura.
- Ningún artículo cambia de unidad. Cambiar la unidad de stock de un artículo con compras sigue prohibido como hoy.

### 2.3 Costo por unidad base: un solo lugar

`costo_base = costo de referencia ÷ contenido_base`, calculado **solo** en la base, en una función interna
(`_inv_costo_base`), y publicado por `inv_costos` como tres claves nuevas por artículo: `unidad_base`,
`contenido_base`, `costo_base` (null si falta el contenido o el precio; **nunca cero**).

- El recetario (Fase 2) lee `costo_base` y no divide por su cuenta. `inv_insumo_producto.factor` deja de escribirse a
  mano cuando la base del insumo coincide con la del artículo: vale `contenido_base` (queda editable solo para el caso
  de bases distintas, p. ej. un insumo en ml ligado a un artículo en g, con densidad; fuera de esta spec).
- Guarda de código: una prueba que falla si algún `.ts`/`.tsx` fuera de la capa de datos divide un costo por
  `contenido_base` (mismo patrón que `ventasSoloPos.test.ts`).
- **Sin caso especial por mezcla (D9):** `_inv_costo_base` no mira cuántas presentaciones entraron en los 90 días;
  divide la referencia por el único `contenido_base` del artículo.
- El costo por unidad base cambia cuando alguien corrige el contenido (owner o contador, D6-bis). Como el costo de la ficha es una lectura y no
  se guarda, se recalcula solo; la bitácora dice quién lo cambió y cuándo.

## 3. Lector e ingesta

Lógica pura en un archivo nuevo, `src/shared/fe/contenidoArticulo.ts`, que **reusa** `contenidoDelDetalle` (no se copia
ninguna regex ni tabla) y no toca la cascada de `sugerirLinea` más que para llamar a las dos guardas.

### 3.1 De qué fuentes sale la propuesta

Para un artículo de conteo, en este orden:

1. **Detalle de sus líneas de FE** con regla vigente (la última primero): `contenidoDelDetalle(detalle sin código,
   unidad, unidad comercial, CABYS)`. Contenido por unidad de stock = lo leído por unidad de la factura ÷ el factor de
   esa regla (una caja de «24 × 330 ml» con factor 24 → 330 ml por botella). Si el cociente no da el contenido de una
   pieza (más de 1 % de diferencia), la fuente se descarta con su porqué.
2. **Unidad comercial con contenido** («ud 250gr»): la unidad comercial se lee **como texto**, con el mismo lector que
   el detalle, y no solo como pista de empaque (§1.4; punto R-I4 de G-025).
3. **Nombre del artículo** («… 750 ml»): la lectura que ya hace `otraPresentacion`.
4. **Presentación habitual** de la categoría: no es una lectura, son botones a un toque (§4.2).
5. **El mismo artículo en otro local** (cuando exista).

La propuesta devuelve **todas las lecturas de contenido de los últimos 90 días** del artículo (una por línea de FE con
regla vigente: qué leyó, de qué fuente y con qué fecha), no solo la última. Con eso se calcula la confianza de §3.2 y
la pantalla puede mostrar de dónde sale cada número. **No marca mezcla** (D9): si las lecturas no coinciden, eso ya es
confianza baja por «fuentes que se contradicen», nada más.

### 3.2 Confianza

| Confianza | Cuándo | Qué hace la pantalla |
|---|---|---|
| **Alta** | Dos fuentes **independientes** dicen lo mismo (±1 %) y ninguna contradice: dos líneas de FE con distinta llave o distinto proveedor · detalle + unidad comercial · o `contenidoDelDetalle` ya da alta (la unidad comercial es botella o empaque y lo respalda). CABYS de alimento o bebida. | Pre-llenado; puede entrar en «Aceptar las N» si D3 lo permite |
| **Media** | Una sola fuente, o detalle + nombre del artículo (no son independientes: el nombre salió del detalle). Es el caso típico de «Unid». | Pre-llenado; un toque por artículo, nunca en lote |
| **Baja** | Nada legible · fuentes que se contradicen · más de un contenido en el detalle · CABYS no alimentario (la medida puede ser capacidad) · solo se leyó el empaque. | Sin pre-llenar; muestra el porqué y los botones habituales |

**Envases de una pieza aparte de los empaques (hallazgo 313).** Hoy `UC_EMPAQUE` de `contenidoDelDetalle.ts` junta
empaques que agrupan piezas (caja, paquete, fardo) con envases que **son** una pieza (lata, frasco y parecidos), y a
todos les acepta un multipack. La pieza 1 los separa en `UC_ENVASE`, que se comporta como `UC_BOTELLA`: respalda el
contenido de una pieza, nunca un multipack. Qué entrada va a cada conjunto se fija en la pieza 1, con un fixture por
entrada movida.

Lo leído como **empaque** («x24», «caja 12») nunca es contenido de un artículo en `ud` o `botella` (eso es el factor);
solo propone unidades para un artículo en `paquete`, con confianza media.

### 3.3 Guarda de contenido: «la factura contradice al artículo → a confirmar»

Al proponer o elegir un artículo **existente** para una línea (cualquier origen: código, CABYS, nombre, a mano, foto,
asistente):

- Se lee el contenido de la línea (por unidad de stock, con el factor propuesto) y se compara con el del artículo:
  primero `unidad_base` + `contenido_base`; si el artículo todavía no lo tiene, contra su nombre (lo de hoy).
- **Contradice** si la clase es distinta (g contra ml contra ud) o la cantidad difiere más de 1 %
  (`TOLERANCIA_PRESENTACION`; la onza contra ml se toma como onza líquida, como hoy).
- Si contradice: la línea queda **«a confirmar: otro contenido»**, con el porqué en una frase («la factura dice 1 kg y
  este artículo se usa por unidad»), **no entra en ningún lote** y ofrece «Es otro artículo» (crear o elegir) antes que
  «Asociar igual».
- «Asociar igual» pide un segundo toque y deja **una fila en la bitácora de la 219** (hallazgo 314; D10 del dueño,
  3-dic): quién, cuándo, qué línea y qué aviso se pasó por alto (§5). No cambia el contenido del artículo. Mientras la
  219 no esté aplicada, el segundo toque existe pero no deja fila (la pieza 2 va antes que la 3).
- Si alguno de los dos lados no dice nada: sin guarda, como hoy. La guarda **no reemplaza** a la ×3 del costo: se suma.
- Dónde corre: en el cliente, en **una sola función de guarda de presentación** (hallazgo 312) que usan los cuatro
  caminos: «Por factura» (`aProducto`), la elección a mano, la confirmación de fotos y el asistente de IA cuando
  exista. Ninguna pantalla compara por su cuenta. Una prueba de código falla si un camino que asocia una línea a un
  artículo existente no pasa por esa función (mismo patrón que `ventasSoloPos.test.ts`). La base no lee texto (no hay
  tabla gemela, decisión de AUD-296): solo guarda la fila de «Asociar igual» que le manda la pantalla (D10).

### 3.4 Aviso de nombre: «no se parece al artículo»

- Se compara el detalle (sin código, sin medidas ni empaques: `palabras`) con el nombre del artículo usando la
  `similitud` que ya existe. Si es **menor que 0,34** y `coincideNombre` es falso → aviso «el nombre de la factura no se
  parece a “<artículo>”».
- Efecto: fuera de lotes y segundo toque para asociar, igual que §3.3. No bloquea.
- Vale también para la elección **a mano**, la foto y el asistente (hoy el umbral de 0,5 solo cubre la sugerencia por
  CABYS): vive en la misma función de guarda de §3.3.
- El umbral 0,34 es un punto de partida: la pieza 1 lo fija repitiendo las 296 reglas vigentes; criterio, avisar en
  ≤ 5 % de las reglas que el dueño ya dio por buenas (techo medido hoy: 3,7 %).

## 4. Limpieza: «Completar contenido»

### 4.1 Dónde vive

Dentro de **«Artículos y costos»**, sin pestaña nueva: una franja arriba, «Completar contenido · faltan N», que abre
la lista en el mismo lugar (y un filtro «sin contenido» en el listado de siempre). Cuando llega a cero, la franja
desaparece. Un artículo nuevo creado desde «Pendientes» ya nace con el contenido propuesto en su formulario.

### 4.2 Una fila, un toque

Cada fila muestra: nombre · unidad de stock · de dónde sale la sugerencia («última factura, hace 6 días») · y botones:

| Caso | Botones |
|---|---|
| Con sugerencia (alta o media) | **«Sí, 750 ml»** · «Se usa por unidad» · «Otro…» |
| Sin sugerencia, bebidas | **«750 ml»** · «1 L» · «375 ml» · «330 ml» · «355 ml» · «Otro…» (los de su categoría, D4) |
| Sin sugerencia, alimentos | **«Se usa por unidad»** · «Otro…» |
| Insumos | **«No va en recetas»** · «Se usa por unidad» · «Otro…» |
| Regla con factor 1 hacia litro, galón o g (§1.3) | «Revisar factor» → abre la regla en el camino de hoy |
| Regla sin palabras en común (§1.3) | «Revisar asociación» → ídem |

- «Otro…» abre un campo con número y unidad (g, kg, ml, L, oz, lb, ud); convierte con la tabla única y muestra el
  resultado antes de guardar («1 botella = 1 800 ml»).
- Después de cada toque: «Deshacer» durante unos segundos, y editable desde la ficha del artículo (owner y contador).
- **Manager (D6-bis):** en su local ve solo las filas **sin contenido** y dos botones: «Sí, N» (la sugerencia que sale
  de la factura) y «Se usa por unidad». No ve «Otro…», los botones habituales, «No va en recetas» ni «Deshacer», y en
  la ficha el contenido ya cargado le aparece de solo lectura: si algo quedó mal, lo corrige owner o contador.
- Si el contenido elegido contradice lo que dicen sus facturas, avisa antes de guardar (la misma guarda de §3.3, al
  revés).

### 4.3 Orden

1. Por categoría: **alimentos → bebidas sin alcohol → licores → vinos → cervezas → insumos** (insumos plegado).
2. Dentro de cada una: por **monto comprado en los últimos 30 días**, de mayor a menor (lo que más pesa en el food
   cost, primero).
3. Los que tienen sugerencia antes que los que no.

Con los números de hoy: 112 filas de receta (48 con sugerencia) y 50 de insumos plegadas.

## 5. Migración 219 (se describe; **no se escribe** en este PR)

> **3-dic (pieza 3): se escribió como 222**, no 219: la 220 entró a prod antes y Branching (R16) rechaza una versión menor
> que la última aplicada. Archivo `supabase/migrations/222_inv_contenido_por_unidad.sql`, pase
> [PASE-222](../pases/PASE-222-contenido-por-unidad.md). Diferencias con esta tabla (decisiones de la pieza 3, para el dueño):
> (1) `fe_lineas` no tiene `id`: la función es `inv_asociar_igual_registrar(p_linea, p_producto, p_aviso)` con
> `p_linea = 'fe:<clave>:<n.º de línea>'` (como la manda la pieza 2, #450; es la misma llave que `inv_movimientos.origen_linea`),
> y la bitácora guarda esa llave (`fe_linea`) y, resuelta, `fe_comprobante_id` + `fe_numero_linea` (FK compuesta a `fe_lineas`); (2) `inv_producto_contenido`
> suma `p_lectura` opcional (lo que mostró la pantalla); (3) `inv_producto_crear` nueva lleva también `p_origen` y no tiene
> valores por defecto (con defaults, PostgREST no distingue las dos firmas); (4) D6-bis como lo ajustó el dueño el 3-dic (y en la
> ronda 2): el manager completa un vacío con factura, nombre, los botones de sugerencia u «Otro…» y deshace lo que él cargó;
> corregir lo de otro y «no va en recetas», no; solo artículos activos; (5) base `ud` ⇒ contenido entero (restricción nueva).

Número **219, reservado el 3-dic** en `migraciones-reservadas.json` y en la tabla de ESTADO (solo el registro, sin
`.sql`). El contraste con G-025 ya está hecho (§9.1); falta solo la firma de la 219.

| Parte | Qué |
|---|---|
| **Columnas en `inv_productos`** | `unidad_base` text null (`g`, `ml`, `ud`) · `contenido_base` numeric null (> 0, ≤ 1 000 000) · `contenido_origen` text null (lista de §2.1) · `contenido_por` uuid · `contenido_en` timestamptz |
| **Restricciones** | base y contenido, los dos o ninguno (salvo `no_aplica`: los dos nulos) · unidad g ⇒ (g, 1) · litro ⇒ (ml, 1 000) · galón ⇒ (ml, 3 785) · unidad `ud` con base `ud` ⇒ contenido 1 · `no_aplica` solo en artículos de conteo |
| **Relleno** | Solo artículos de medida (activos e inactivos): base y contenido fijos, origen `medida`. **Ningún artículo de conteo se llena solo.** |
| **Tabla nueva** | `inv_producto_contenido_bitacora` (solo inserta): `tipo` (`contenido` · `asociar_igual`), artículo, local, antes, después, origen, lectura mostrada, quién, rol, cuándo. **Cada fila lleva su fecha; no hay vigencia «desde/hasta»** (el contenido vigente es el de `inv_productos`; la historia es la lista de filas en orden). Para `asociar_igual` (D10): además `fe_linea_id` (la línea) y `aviso` (`otro_contenido` · `nombre` · `ambos`), con antes y después nulos. Restricción: `fe_linea_id` y `aviso` obligatorios en `asociar_igual` y nulos en `contenido`. RLS de lectura como `inv_productos` |
| **Funciones nuevas** | `_inv_base_de_unidad(unidad)` · `_inv_costo_base(referencia, contenido)` · `inv_producto_contenido(p_id, p_base, p_contenido, p_origen)` (guarda, valida, escribe bitácora; `null` lo quita) · `inv_contenido_pendientes(p_local)` (la lista de §4 con las líneas de FE de 90 días necesarias para proponer) · `inv_asociar_igual_registrar(p_linea, p_producto, p_aviso)` (solo inserta la fila `asociar_igual`; valida rol y local; no asocia ni toca `inv_linea_resolver`) |
| **Funciones que cambian** | `inv_costos`: suma `unidad_base`, `contenido_base`, `costo_base` por artículo; todo lo demás, idéntico · `inv_producto_crear`: acepta base y contenido opcionales (firma nueva; la vieja se conserva) |
| **Guardas (R13)** | Para sin tocar nada si: falta la 208/210/218 · alguna columna o función nueva ya existe · el cuerpo vivo de `inv_costos` o `inv_producto_crear` no es el medido (md5 sin espacios, leído en prod en solo lectura antes de la firma) · existe un artículo con unidad fuera de la lista |
| **Permisos** | Leer: owner y contador; manager, su local (la RLS de hoy) · **completar un artículo sin contenido:** owner, contador y **manager de su local** (`_fe_rol_compras` + `_fe_puede_local`); el manager solo con origen `factura` o «se usa por unidad» · **corregir o quitar un contenido existente, y marcar «no va en recetas»: solo owner y contador** (D6-bis: el contenido define el costo por unidad, y el costo a mano ya es solo de owner y contador, mig 208:470). La regla vive en `inv_producto_contenido`, no en la pantalla · registrar «Asociar igual»: quien hoy puede asociar la línea · `costo_base`: lo ve quien hoy ve `inv_costos` · cajero y resto del personal: nada · sin `grant` de escritura directa: solo por función |
| **Vuelta atrás** | `scripts/sql/219_rollback.sql`: repone los cuerpos anteriores de `inv_costos` e `inv_producto_crear` (guardados por md5), borra las funciones nuevas, la bitácora y las cinco columnas. No hay nada que «devolver» en stock ni en costos porque nada de eso cambió. Antes de borrar, la bitácora se exporta (son las decisiones de una persona) |
| **Pruebas** | `scripts/sql/219_pruebas.py`: batería con mutaciones (quitar cada restricción y cada chequeo de rol → cae un caso), permisos con JWT de cada rol en `begin read only` (incluye: manager sobre un artículo que ya tiene contenido → rechaza; manager con origen `manual` o `habitual` → rechaza; manager de otro local → rechaza), contrato «`inv_costos` antes = después menos las 3 claves nuevas» sobre datos de prod en staging, y P2 (§6) |

**Qué NO toca:** `inv_movimientos`, `inv_linea_producto`, `inv_linea_resolver`, `inv_compras_sincronizar`, la guarda
×3, `inv_cola`, `fe_*`, Caja (`documents`, `cash_movements`, `suppliers`), pagos, P&L, Edge Functions y los archivos
sagrados (`cashUtils.ts`, `tipCalculations.ts`, `cierrePozo.ts`, `posFiscal.ts`). No mueve plata ni cambia ningún costo
ya calculado.

## 6. Piezas, en PRs chicos

Cada pieza entra oculta detrás del interruptor del dueño (regla del 2-dic); una validación física con la entrega
completa; máximo 3 rondas por PR; esquema con firma y verificador independiente.

| # | Pieza | Toca | Firma | Criterios de aceptación (medibles) |
|---|---|---|---|---|
| 0 | Esta spec y D1–D8 | docs | diseño (**firmado 3-dic**) | — |
| 1 | **Lógica pura** `contenidoArticulo.ts`: propuesta por artículo con todas las lecturas de 90 días (sin marca de mezcla, D9), confianza, **una sola función de guarda de presentación** (contenido + nombre) para Por factura, elección a mano, foto y asistente (312); `UC_ENVASE` separado de `UC_EMPAQUE` (313); unidad comercial leída como texto (R-I4). Script de medición de solo lectura | código sin pantalla | OK | ≥ 30 fixtures ficticios (tabla de §6.1) con mutación: cada regla rota tira al menos un caso · la medición con la función real reemplaza los números de §1.2 y §1.3 (se anota la diferencia con la aproximación) · umbral de nombre fijado con ≤ 5 % de avisos sobre las reglas vigentes · prueba de código que cae si un camino que asocia a un artículo existente no llama a la función de guarda (mutación: quitar la llamada en cada camino → cae) · 0 cambios en las pruebas de `sugerencias`; en las de `contenidoDelDetalle` cambian solo los casos de envase de una pieza (313), cada uno con su mutación |
| 2 | **Guardas en la ingesta** (cliente): «a confirmar: otro contenido» y «no se parece» en Por factura / Pendientes, en la elección a mano y en la confirmación de fotos, todas por la función única de la pieza 1; nunca en lote | pantalla | OK | Los dos casos de §1.6 (ficticios) quedan fuera del lote y piden segundo toque · repetición sobre las líneas de los últimos 30 días (1 154): avisos ≤ 5 % de las propuestas a artículo existente · el % de líneas aceptables en lote no baja más de 2 puntos · P2: la cascada sobre 1 154 × 3 líneas no tarda más de 10 % sobre hoy |
| 3 | **Migración 219** (§5) | esquema | **firma** | Batería y mutaciones verdes · contrato de `inv_costos`: md5 idéntico de todo lo que ya devolvía, con datos de prod · 107 artículos de medida con base tras el relleno, 0 de conteo tocados · D6-bis probada en la base (el manager completa, no corrige) · «Asociar igual» deja exactamente una fila `asociar_igual` · P2: `inv_costos` con 407 artículos y 4 789 movimientos ×3 ≤ 10 % sobre hoy; `inv_contenido_pendientes` ≤ 500 ms · permisos por rol probados con JWT real |
| 4 | **«Completar contenido»** en Artículos y costos (§4) | pantalla + guía | OK | Contador = SQL del anexo (hoy 162; 112 de receta) · un toque guarda y la fila sale; deshacer devuelve el estado exacto (bitácora con dos filas) · carga ≤ 2 s en teléfono con volumen ×3 · 0 pestañas nuevas (prueba de `InventarioModule`) · recorrido por rol (`satori-verificar`): owner y contador (todo); manager de su local (solo completa: dos botones, sin corregir); cajero no entra · **depende de 291** |
| 5 | **Costo por unidad base a la vista**: en Artículos y costos, «₡ por ml / g / ud» al lado del costo de hoy; guarda de código de §2.3 | pantalla | OK | Para cada artículo con contenido, `costo_base × contenido_base = referencia` (±0,000001) · sin contenido o sin precio: «falta el contenido» / «sin precio», nunca 0 · la prueba de guarda cae si un componente divide por su cuenta |
| 6 | **Medición a 2 semanas** (§7) y ajuste de umbrales | docs + solo lectura | — | Tabla de §7 con los números reales; decisión «seguir / frenar» |

Orden: **1 → 2** (ya frenan asociaciones equivocadas, sin esquema) **→ 3 → 4 → 5 → 6**. Las piezas 1 y 2 valen aunque
la 219 no se firme.

**Dependencia antes de la pieza 4: desactivar y reasignar artículos (hallazgo 291; cola #7 de
`PROMPT-CONTINUACION.md`, edición del catálogo).** «Es otro artículo» y la limpieza de la lista van a dejar artículos
duplicados o mal asociados a la vista; sin poder desactivarlos y pasar sus reglas a otro artículo, la lista no llega a
cero. Va en su propio PR, antes de la pieza 4; las piezas 1 a 3 no lo necesitan.

### 6.1 Fixtures (todos ficticios)

| Línea de factura (detalle · unidad · u. comercial) | Artículo (unidad) | Factor | Esperado |
|---|---|---|---|
| «ACEITE SESAMO TOSTADO 500ML» · Unid · — | Aceite de sésamo (botella) | 1 | propone ml 500, media |
| ídem + segunda FE de otro proveedor «ACEITE SESAMO 0.5 L» | ídem | 1 | alta |
| «CERVEZA RUBIA 330ML 1X24» · Unid · CJ | Cerveza rubia (botella) | 24 | propone ml 330, alta |
| «VINO BLANCO SECO» · Unid · — | Vino blanco seco (botella) | 1 | baja; botones 750 ml · 1 L · 375 ml |
| «LIMON MESINO» · Unid · — | Limón (ud) | 1 | baja; primero «Se usa por unidad» |
| «NORI HOJAS X50» · Unid · PQ | Alga para rollos (paquete) | 1 | propone ud 50, media |
| «QUESO CREMA» · Unid · «ud 250gr» | Queso crema (ud) | 1 | propone g 250, media (fuente: unidad comercial) |
| «BOLSA BASURA 30 GAL X10» · Unid · — (CABYS no alimentario) | Bolsa de basura (paquete) | 1 | no lee contenido; primero «No va en recetas» |
| «SALSA PICANTE 150ML y 300ML» | Salsa picante (botella) | 1 | baja: más de un contenido |
| «CAFE MOLIDO 1KG» · Unid | Café en cápsulas (ud; base ud, 1) | 1 | **guarda de contenido**: a confirmar, fuera de lote |
| «RON AÑEJO 750ML» · Unid | Licor de coco (botella; ml 750) | 1 | contenido igual → **aviso de nombre**, fuera de lote |
| «SAKE MESA 1.8L» · Unid | Sake de mesa (botella; ml 720) | 1 | guarda de contenido: «la factura dice 1,8 L y el artículo es de 720 ml» |
| «LECHE ENTERA 1000 ML» · Unid | Leche entera (botella; ml 1 000, escrito «1 L») | 1 | sin aviso (±1 %) |
| «REFRESCO COLA 12OZ» · Unid | Refresco cola (botella; ml 355) | 1 | sin aviso (onza líquida) |
| «TORNILLO 85X120» · Unid | — | — | medida física: no es contenido ni empaque |

## 7. Medición y criterio «vale la pena» (a 2 semanas de la entrega de la pieza 4)

| Medida (solo lectura, semanal) | Hoy | Vale la pena si |
|---|---|---|
| Artículos activos de receta con unidad base | 107 de medida; 0 de 112 de conteo | ≥ 95 % de los de receta (medida + conteo) |
| % del monto comprado en 30 días, categorías de receta, con `costo_base` | solo lo comprado en artículos de medida | ≥ 95 % |
| Tiempo del dueño para dejar la lista de receta en cero | — | ≤ 20 minutos en total (cronómetro del dueño) |
| Sugerencias aceptadas tal cual, sobre las mostradas | — | ≥ 70 % |
| Contenidos corregidos después de aceptados | — | ≤ 2 % |
| Asociaciones a otra presentación u otro artículo que entraron en lote | 2 conocidas | 0 |
| «Asociar igual» registrados en la bitácora (D10) | — | cada uno revisado por owner o contador; si pasan de 1 de cada 5 avisos, el aviso es ruido |
| Artículos activos con más de una presentación comprada en 90 días (mezcla, hallazgo 311; D9) | 13 candidatos | sin meta: se cuenta cada semana. Si sube, o si alguno está entre los de mayor monto comprado de su categoría, se reabre D9 |
| Avisos (contenido + nombre) sobre propuestas a artículo existente | — | ≤ 5 %; y ≥ 30 % de los avisos terminan en «es otro artículo» (si no, es ruido: subir el umbral) |
| Métrica semanal de COMPRAS (BASE-PROFUNDIDAD) | la vigente | sin retroceso |

**Si no se cumple:** se conserva lo que sí sirvió (las guardas de la pieza 2 y la base fija de los artículos de medida)
y el contenido de los de conteo vuelve al plan anterior: pedirlo al ligar cada insumo en el recetario.
**Métrica de altitud que se suma a BASE-PROFUNDIDAD** (en el PR de la pieza 3, con su SQL corrido): la segunda fila.

## 8. Riesgos y vuelta atrás

| Riesgo | Cómo se cuida | Vuelta atrás |
|---|---|---|
| Un contenido mal cargado contamina el costo de todas las recetas que usan el artículo | Sugerencia con su origen a la vista; contradicción con las facturas avisa antes de guardar; bitácora; nunca se llena solo | Corregir el contenido: el costo se recalcula solo (no se guarda) |
| La guarda frena compras legítimas y vuelve el ruido | Tolerancia 1 %; solo avisa si los dos lados dicen algo; tope de 5 % medido antes de entregar; no bloquea | Interruptor del dueño apagado: propuestas como hoy |
| Dos presentaciones del mismo artículo (750 ml y 1 L) | Son dos artículos; la guarda ofrece «Es otro artículo» | — |
| **Mezcla ya comprada (311, D9: no se hace nada).** Un artículo con compras de dos presentaciones en 90 días tiene un costo de referencia promediado entre las dos y un solo contenido: su costo por unidad base sale corrido, sin ninguna señal en pantalla, y lo arrastra toda receta que lo use | Riesgo **aceptado por el dueño** (3-dic). Lo que lo achica: la guarda de §3.3 frena las compras nuevas de otra presentación, y los 90 días van sacando las viejas. Se cuenta cada semana (§7) | Reabrir D9: marcar la mezcla o devolver `null` es un cambio de `_inv_costo_base`, sin tocar datos |
| El manager completa mal un contenido y no puede corregirlo (D6-bis) | Solo puede aceptar lo que sale de la factura o «se usa por unidad»; bitácora con quién y cuándo | Lo corrige owner o contador desde la ficha |
| «Asociar igual» se vuelve costumbre | Segundo toque, nunca en lote, fila en la bitácora (D10) y medida en §7 | — |
| `inv_costos` más lenta (la usa Artículos y costos en cada carga) | P2 ×3; la división es por fila, sin lecturas nuevas | `219_rollback.sql` |
| Alguien toma `contenido_base` y divide en la pantalla (dos cuentas distintas) | Prueba de guarda de código (§2.3) | — |
| Artículo de medida con factor mal puesto («1 Unid = 1 g») da un costo por g absurdo | No lo arregla esta spec: lo muestra («revisar factor», 10 reglas hoy) | Camino de hoy (Líneas y costos) |
| Densidad (insumo en ml, artículo en g) | Fuera de alcance; el recetario conserva su factor editable para ese caso | — |

## 9. Decisiones del dueño

| # | Decisión | Opciones | Recomendación | Firma |
|---|---|---|---|---|
| **D1** | Dónde vive el contenido | (a) en el artículo: unidad base + contenido, una vez por artículo y local · (b) en cada regla de proveedor (un contenido por presentación comprada) · (c) solo en el recetario, al ligar cada insumo (plan anterior) | **(a)** (firma: esquema, mig 219) | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D2** | Otra presentación del mismo producto (750 ml y 1 L) | (a) son dos artículos; la guarda ofrece crear el otro · (b) un artículo con varios contenidos | **(a)**: el conteo necesita saber qué botella es | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D3** | Cómo se completa | (a) un toque por artículo, siempre · (b) además «Aceptar las N de confianza alta» por categoría, con la lista a la vista | **(a)** al arrancar (son 112); (b) cuando abra el segundo local | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D4** | Botones de presentación habitual cuando la factura no dice el tamaño | (a) sí, por categoría (vinos y licores: 750 ml · 1 L · 375 ml; cervezas y bebidas: 330 · 355 · 500 ml), nunca preseleccionados · (b) no, siempre escribir | **(a)**: en vinos y licores el lector solo acierta 4 de 17 | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D5** | Dónde corre la guarda de contenido | (a) en la pantalla (único punto de paso de las propuestas) y se mide 2 semanas · (b) además, la base guarda en la regla lo que decía la factura y si se confirmó «igual» (otra migración, toca `inv_linea_resolver`) | **(a)**; (b) solo si en la medición se escapa alguna | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D6** | ¿El manager completa contenido en su local? | (a) sí: no es plata y él conoce el producto · (b) solo owner y contador | **(a)**; el costo a mano sigue siendo solo owner y contador | Firmada el 3-dic (a) y **REEMPLAZADA el 3-dic (tarde) por D6-bis** |
| **D6-bis** | Qué puede hacer el manager con el contenido | (a) solo **completar** artículos sin contenido de su local, desde la factura o con «se usa por unidad»; corregir un contenido existente es de owner y contador · (b) completar y corregir (la D6 original) | **(a)**: el contenido define el costo por unidad, y el costo a mano ya es solo de owner y contador (mig 208:470) | **DECIDIDA por el dueño 3-dic (tarde): opción (a).** Reemplaza a D6 y a la fila «Permisos» de §5 |
| **D7** | Insumos (50 de conteo; limpieza, descartables) | (a) plegados, con «No va en recetas» como primer botón · (b) fuera de la lista hasta que exista «va / no va a inventario» · (c) se completan igual que el resto | **(a)** | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D8** | Las 10 reglas con factor 1 hacia litro, galón o g y las 11 sin palabras en común | (a) se muestran en la misma lista como «revisar», y se corrigen por el camino de hoy · (b) lista aparte · (c) no se muestran | **(a)** | **FIRMADA por el dueño 3-dic: opción (a)** |
| **D9** | Artículos con mezcla de presentaciones en los 90 días del costo (hallazgo 311; 13 candidatos en prod) | (a) nada: el costo por unidad base se calcula como dice §2.3 · (b) marcar la mezcla en pantalla · (c) devolver `null` hasta que se separen | — | **DECIDIDA por el dueño 3-dic (tarde): «nada» (a).** Sin marca y sin `null`; decisión consciente, con el riesgo en §8 y la cuenta semanal en §7 |
| **D10** | Registro de «Asociar igual» (hallazgo 314) | (a) una fila en la bitácora de la 219: quién, cuándo, línea y aviso pasado por alto · (b) sin registro en la base | — | **DECIDIDA por el dueño 3-dic (tarde): opción (a).** Columnas y función en §5. Ajusta D5: la guarda sigue corriendo en la pantalla, pero el «igual» queda en la base, sin tocar `inv_linea_resolver` |

### 9.1 Contraste de la entrega G-025 (3-dic)

Entrega del auditor externo, contrastada contra el código por el coordinador antes de tomar nada. Se anota por número
de hallazgo; el texto de la entrega no se copia acá.

| Hallazgo o punto | Qué se toma | Dónde queda |
|---|---|---|
| 311 | Mezcla de presentaciones: se conoce y **no se actúa** (D9) | §2.1, §2.3, §7, §8 |
| 312 | Una sola función de guarda de presentación para Por factura, elección a mano, foto y asistente, con prueba que cae si un camino la saltea | §3.3, §3.4, piezas 1 y 2 |
| 313 | Envases de una pieza (`UC_ENVASE`) separados de `UC_EMPAQUE` | §3.2, pieza 1 |
| 314 | «Asociar igual» deja fila en la bitácora (D10) | §3.3, §5, §7 |
| R-I4 | La unidad comercial se lee como texto | §3.1, pieza 1 |
| Propuesta | Devuelve todas las lecturas de contenido de 90 días, sin marcar mezcla | §3.1, pieza 1 |
| Bitácora | Filas con su fecha, no «desde/hasta» | §5 |
| 291 | Desactivar y reasignar artículos antes de la pieza 4 (cola #7) | §6 |

## 10. Qué NO se verificó y decisiones propias de quien escribe

- **No verificado:** los conteos de «contenido legible» salen de una expresión regular en SQL, no de
  `contenidoDelDetalle` (no descarta medidas físicas, fracciones ni CABYS no alimentario, y cuenta «tiene algún
  contenido», no «tiene uno solo»): pueden estar algo inflados. «Sin palabra en común» usa prefijos de 4 letras, no
  la `similitud` real; el umbral 0,34 no está medido. No se midió el monto comprado por categoría (la primera columna
  de §7 queda sin número de hoy a propósito: sería un monto real). No se corrió nada en staging. No se probó ninguna
  pantalla. Es una foto del 3-dic ~09:45 CR.
- **No verificado:** que las dos asociaciones equivocadas del pedido se hubieran frenado; se razonó con el código
  (`otraPresentacion`, `aProducto`) y la conclusión es que la guarda de contenido frena una y el aviso de nombre la
  otra, no las dos la misma.
- **Decisiones propias:** el contenido va en el artículo y no en la regla (D1) · la guarda corre en el cliente (D5) ·
  se agregó el estado «no va en recetas», los botones de presentación habitual y la lectura de la unidad comercial,
  que el pedido no traía · `cervezas` se ordenó después de vinos · la 219 quedó reservada (pedido del coordinador, 3-dic) · no se actualizó ninguna guía de `docs/sop-app/` (no cambia ninguna pantalla todavía) · la 219 no
  incluye la guarda en la base.
- **3-dic (tarde), al anotar D6-bis, D9, D10 y G-025 (PR solo de docs):** no se releyó prod ni se corrió nada; el
  «13 candidatos» de la mezcla y la verificación en código de 311–314 son del coordinador, no de quien escribe. Lo
  único comprobado acá: `UC_EMPAQUE` en `src/shared/fe/contenidoDelDetalle.ts` y el chequeo de rol de la mig 208 en la
  línea 470. Del hallazgo 310 el pedido no traía ningún cambio para esta spec: por eso no tiene fila en §9.1.
  **Decisiones propias de esta vuelta, para que el dueño las confirme o cambie antes de la firma de la
  219:** (1) el manager no tiene «Otro…», botones habituales, «No va en recetas» ni «Deshacer» (lectura estricta de
  D6-bis); (2) «Asociar igual» se registra con una función nueva, `inv_asociar_igual_registrar`, y tres columnas
  (`tipo`, `fe_linea_id`, `aviso`) en la misma bitácora; (3) hasta que la 219 esté aplicada, «Asociar igual» no deja
  fila; (4) el criterio «0 cambios en las pruebas de `contenidoDelDetalle`» de la pieza 1 se aflojó para los casos de
  envase (313), porque separar `UC_ENVASE` cambia ese archivo; (5) qué entradas pasan a `UC_ENVASE` se deja para la
  pieza 1; (6) las metas de las dos filas nuevas de §7.
- **Método de lectura de prod:** conector, ref `yiczgdtirrkdvohdquzf` confirmado antes, cada consulta dentro de
  `begin read only … rollback`. No se escribió nada. Ningún detalle, nombre ni monto salió de la sesión.

## Anexo — SQL de solo lectura para recalcular

```sql
begin read only;
-- §1.1 y contador de la lista (§4)
select categoria, unidad, count(*) filter (where activo) activos
  from public.inv_productos group by rollup (categoria, unidad) order by 1 nulls last, 2 nulls last;
-- §1.3 reglas vigentes por unidad del artículo y factor 1
select p.unidad, (r.factor = 1) factor_1, count(*)
  from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id
 where r.vigente group by 1, 2 order by 3 desc;
-- §1.5 volumen
select (select count(*) from public.fe_lineas) lineas,
       (select count(*) from public.inv_movimientos) movimientos,
       (select count(*) from public.inv_movimientos where estado = 'vigente') vigentes;
rollback;
```

La lectura de contenido (§1.2, §1.3 y §1.4) se recalcula con el script de la pieza 1, que corre la función real sobre
las líneas leídas en solo lectura y devuelve solo conteos.
