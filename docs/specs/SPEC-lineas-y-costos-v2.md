# SPEC — Inventario → «🧮 Líneas y costos» v2: por factura, con sugerencia y un toque

> **Clase:** SPEC de INVESTIGACIÓN / DECISIÓN. **No autoriza código**: cada fase se construye con la firma del dueño
> sobre sus decisiones (§10). **Fecha:** 2026-11-30. **Base:** `main` `749d615` (F3-mín, mig 208, PR #400 en prod).
> **Reemplaza** el diseño de pantalla de §6.2 de [SPEC-compras-stock-costos](../inventario/SPEC-compras-stock-costos.md);
> el modelo de datos de la 208 (ledger, reglas, costo) **se conserva**.
> Mediciones: prod en SOLO LECTURA el 30-nov ~14:30 CR (conteos; ningún nombre ni monto sale de la base).

## 0. En corto

- **El pedido del dueño (30-nov, tras probar en prod):** esperaba que la información saliera directo de la factura;
  revisar producto por producto sin ver la factura es imposible. Decisión: rediseño completo.
- **Respuesta a su pregunta:** sí. El XML trae, por línea y exacto: código del proveedor, CABYS, descripción, cantidad,
  unidad de medida (catálogo de Hacienda), precio unitario, descuento e impuesto. **Ya lo guardamos todo** (§1). El PDF
  es el mismo contenido dibujado: no agrega datos y hoy ni siquiera se ingiere.
- **Lo único que el XML no dice:** (a) cuál producto de NUESTRO catálogo es, la primera vez; (b) cuando viene por
  «Unid», qué trae adentro esa unidad. Eso se resuelve una vez por proveedor + código y no se vuelve a preguntar.
- **Por qué la pantalla actual se siente manual:** el catálogo `inv_productos` está **vacío** en prod (0 productos), así
  que «¿Qué es?» no tiene nada que ofrecer y cada línea obliga a «Crear producto nuevo» con 5 campos; la pantalla no usa
  la unidad del XML para proponer la conversión (de ahí «1 kg = 1 gramos»); y agrupa por línea suelta, sin la factura.
- **«De foto por confirmar 1382»:** las 1382 son fotos viejas «falta FE vencida» (jun–nov). **Ninguna** es «recibo sin
  FE». La 209 (PR #401) las saca a **todas**: el número queda en 0 al entrar la 209, sin trabajo del dueño (§4).
- **Recomendación:** Opción B (§7): vista por factura con el comprobante al lado, sugerencia automática y «Aceptar las
  sugeridas». **Fase 0 sin migración** para destrabar esta semana; **una migración** (número: próxima libre según orden de entrada, D9) para lo que necesita base.

## 1. Qué trae el XML y qué guardamos

### 1.1 Línea del XML v4.4 (`DetalleServicio/LineaDetalle`) contra `fe_lineas` (mig 199)

Fuente del lado nuestro: `src/shared/fe/parseFe.ts` (el parseo) y la tabla `fe_lineas`. Los nombres de nodo del lado de
Hacienda que el parseo **no** lee salen del esquema v4.4 y **hay que confirmarlos contra el XSD al construir** (acá no
se abrió el XSD ni un XML crudo del bucket).

| Nodo del XML | Qué es | ¿Lo guardamos? | Sirve para |
|---|---|---|---|
| `NumeroLinea` | orden en la factura | sí · `numero_linea` | mostrar la factura en su orden |
| `CodigoCABYS` (v4.3: `Codigo`) | código de Hacienda del bien (13 dígitos) | sí · `cabys` | pista de categoría y cuenta; empate entre proveedores |
| `CodigoComercial` (`Tipo` + `Codigo`, se repite) | código del proveedor (tipo 01 = del vendedor) | **uno solo** (prefiere tipo 01) · `codigo_comercial`, `codigo_comercial_tipo` | **llave de aprendizaje** |
| `Detalle` | descripción del proveedor | sí (300 car.) · `detalle` | nombre propuesto; similitud |
| `Cantidad` | cantidad | sí · `cantidad` | cantidad comprada |
| `UnidadMedida` | catálogo de Hacienda: `Kg`, `g`, `L`, `mL`, `Unid`, `Oz`, `Gal`, `m`, servicios (`Sp`, `Os`, `Al`…), `Otros` | sí · `unidad` | **conversión automática** |
| `UnidadMedidaComercial` | texto libre del proveedor («caja», «saco») | sí · `unidad_comercial` | presentación |
| `PrecioUnitario` | precio sin IVA | sí · `precio_unitario` | mostrar |
| `MontoTotal` | cantidad × precio | sí · `monto_total` | control |
| `Descuento/MontoDescuento` | descuento de la línea | sí, el monto · `descuento` | costo neto |
| `Descuento/NaturalezaDescuento`, código | motivo del descuento | **no** | solo visual |
| `SubTotal` | monto − descuento, sin IVA | sí · `subtotal` | **base del costo** (ya la usa la 208) |
| `Impuesto` (`Codigo`, `Tarifa`, `Monto`) | IVA | sí · `impuesto_codigo/tarifa/monto` | pista (tarifa 1 % = canasta básica → alimentos) |
| `Impuesto/Exoneracion`, `BaseImponible` | exoneraciones | **no** | no afecta el costo sin IVA |
| `ImpuestoNeto`, `MontoTotalLinea` | impuesto neto y total | sí | control contra el total |
| `DetalleSurtido`, `PartidaArancelaria`, `TipoTransaccion` | combos, aduana, tipo de operación | **no** | casos raros; no bloquean |

Cabecera (`fe_comprobantes`): clave, consecutivo, tipo, fecha, emisor (cédula y nombres), receptor, moneda, tipo de
cambio, condición y plazo, medio de pago, totales, referencia (NC/ND) y `xml_path` (el XML original en el bucket privado
`fe-xml`, que hoy lee solo la Edge con service role).

**Conclusión:** para el costo y para **dibujar la factura** no falta ningún dato: sale de `fe_comprobantes` +
`fe_lineas`, sin tocar el bucket. No hace falta cambiar la ingesta.

### 1.2 Muestra real (prod, 30-nov; la ingesta arrancó ese día)

| Medida | Valor |
|---|---|
| Comprobantes · líneas · emisores | 5 · 42 · 3 (todas v4.4, facturas, un local) |
| Líneas sin CABYS / sin código comercial / sin detalle / sin unidad / sin cantidad / sin precio / sin subtotal | 0 en las siete |
| `UnidadMedida` | `Kg` 23 líneas · `Unid` 19 |
| `UnidadMedidaComercial` cargada | 0 |
| Líneas con descuento | 0 |
| Combinaciones proveedor + código + unidad | 29 (17 por kg · 12 por Unid); 13 ya se repiten en 5 facturas |
| Un código con dos descripciones distintas | 0 (el código es estable) |
| Un CABYS compartido por dos códigos | 0 (en esta muestra el CABYS casi identifica el producto) |
| Líneas «Unid» con el tamaño escrito en el detalle | 0 de 12 |
| Catálogo `inv_productos` · reglas aprendidas · movimientos | **0 · 0 · 0** |
| Códigos que ya están en el mapa viejo `supplier_item_map` (mig 017; 74 filas) | 8 de 29 |
| `ingredients` del módulo viejo | 47 (unidades sin normalizar) |
| `fe_emisor_proveedor` · `proveedor_compras_config` · cruces vigentes | 0 · 0 · 0 |

La muestra es chica (un día). Los criterios de §9 se miden de nuevo cuando la 209 cargue el histórico (~6 meses).

### 1.3 Qué aporta el PDF

Nada estructurado: es la representación gráfica del mismo XML (a veces con logo o una nota al pie). Hoy **no se
ingiere**: `scripts/apps-script/fe-correo/Codigo.gs` manda solo los XML («Los PDF no se mandan») y el bucket `fe-xml`
guarda solo XML. Leerlo con OCR sería peor que el XML. Su único valor es que el dueño vea «el papel» tal como lo mandó
el proveedor; eso se cubre dibujando el comprobante desde los datos (§3) y, si aun así se quiere el PDF, con la fase 3.

## 2. Sugerencia automática

### 2.1 Cascada (la primera que acierta gana; cada sugerencia dice de dónde sale)

| # | Señal | Qué propone | Confianza | Entra en «Aceptar las sugeridas» |
|---|---|---|---|---|
| 1 | **Regla vigente** (proveedor + código + unidad) | nada que confirmar: ya se aplica sola (208) | exacta | no aplica |
| 2 | Mismo proveedor + código, **otra unidad** | mismo producto, factor recalculado por la tabla de §2.2 | alta | sí |
| 3 | Mapa viejo `supplier_item_map` (mismo código) | el producto equivalente, si ya está en el catálogo nuevo | alta | sí |
| 4 | **Mismo CABYS** ya asociado en el local (otro proveedor) a un único producto | ese producto | media | sí, marcada «por CABYS» |
| 5 | **Nombre parecido** a un producto del catálogo (detalle normalizado, por palabras; umbral a calibrar) | ese producto | media/baja | solo si hay un único candidato sobre el umbral |
| 6 | Sin candidato | **producto nuevo ya llenado** desde la línea (§2.3) | — | sí, como «crear» |
| 7 | Unidad de servicio (`Sp`, `Os`, `Al`…) o línea de flete | **cuenta** del P&L (la última usada con ese proveedor), no producto | media | sí |

Con el catálogo vacío casi todo cae en la 6 las primeras semanas: por eso la 6 tiene que ser de un toque.

### 2.2 Conversión desde `UnidadMedida` (arregla «1 kg = 1 gramos»)

Función pura, en un solo lugar (`src/shared/fe/` y su gemela SQL en la migración de esta spec), con prueba por cada fila:

| `UnidadMedida` | Unidad del producto | Factor propuesto |
|---|---|---|
| `Kg` | g | 1000 |
| `g` | g | 1 |
| `Oz` | g | 28,35 |
| `L` | litro | 1 |
| `mL` | litro | 0,001 |
| `Gal` | galón | 1 (a litro: 3,785) |
| `Unid` | ud · botella · paquete · cubeta · orden | 1 |
| `Unid` | g o litro | **vacío, se pide** (el XML no dice el contenido); si el detalle trae el tamaño («750 ml», «x 24»), se propone y se marca «leído del nombre» |
| par sin fila | cualquiera | vacío, se pide (nunca «1» por defecto) |

Unidad propuesta del producto nuevo: `Kg`/`g`/`Oz` → **g** · `L`/`mL` → **litro** · `Gal` → **galón** · `Unid` → **ud**.
`inv_productos.unidad` no tiene kg ni mL: no hace falta agregarlos. La guarda de 3× de la 208 sigue igual.

### 2.3 Producto nuevo ya llenado (sugerencia 6)

- **Nombre:** el `Detalle` limpio (mayúscula inicial, sin códigos ni dobles espacios); editable en el lugar.
- **Unidad y factor:** §2.2.
- **Categoría y cuenta:** la más usada por ese proveedor en el local; si no hay, por CABYS ya visto; si no, por tarifa
  (1 % → Alimentos). **Área:** la más usada por ese proveedor; si no, General.
- Un toque en **«Crear y asociar»** hace las dos cosas. Si el nombre ya existe en el local, propone asociar a ese.

### 2.4 Dónde corre

- **Reglas (1–4) y la aceptación:** en la base (la migración de esta spec), que es la autoridad.
- **Similitud de nombre (5):** en el cliente, función pura con vitest, sobre el catálogo que ya baja a la pantalla.
  `pg_trgm` no está instalado en prod y no vale una extensión nueva para un catálogo de cientos de filas.
- El servidor **nunca acepta una sugerencia que la persona no vio**: «Aceptar las sugeridas» manda la lista explícita
  (línea → producto o producto nuevo, factor) tal como estaba en pantalla.

## 3. Ver la factura al lado

### 3.1 Pantalla (reemplaza las tarjetas por línea)

1. **Lista de facturas** con algo pendiente, de la más nueva a la más vieja: proveedor, fecha, n.º (últimos dígitos),
   total y «3 de 8 líneas listas». Filtro por proveedor. Arriba, un solo número: «N facturas con líneas por asociar».
2. **Al abrir una factura**, dos paneles (en teléfono, dos pestañas pegadas arriba: «Factura» · «Líneas»):
   - **Izquierda, el comprobante** dibujado desde los datos, con forma de factura: emisor, fecha, consecutivo, y la tabla
     tal cual (línea, código, detalle, cantidad, unidad, precio unitario, descuento, IVA, total) con sus totales. Si esa
     compra está cruzada con una foto de la Bandeja (F2), botón «Ver la foto» (misma URL firmada que ya usa la Bandeja).
   - **Derecha, las mismas líneas en el mismo orden**, cada una con su estado: ✓ ya aprendida · 💡 sugerida (producto,
     conversión y costo que resulta: «2 Kg → 2000 g a ₡X/g») · ✏️ falta un dato. Tocar una línea resalta su renglón en la
     factura.
   - **Abajo:** «Aceptar las N sugeridas» y «Siguiente factura». Cada línea tiene «Cambiar» (otro producto, otro factor, o
     «es un gasto, no un producto» → cuenta).
3. **Costos** (la tabla de abajo de hoy) queda igual; cada producto suma «ver compras» → las facturas de donde salió.

Nota para el encargado (lo que va a ver): deja de ver «Líneas sin asociar» como tarjetas sueltas y pasa a ver una lista
de facturas; al abrir una, la factura a la izquierda y sus líneas a la derecha con la propuesta ya puesta.

### 3.2 Privacidad

- **Fase 0 y 1 no tocan Storage:** el comprobante se arma con `fe_comprobantes` y `fe_lineas`, que ya tienen RLS: owner y
  contador todo; manager solo su local; el resto y `anon`, nada (199/207). No se abre el bucket `fe-xml`.
- **Si se suma el PDF o el XML original (fase 3):** bucket privado (el mismo `fe-xml` u otro, nunca público); **ninguna
  política de lectura** para `authenticated`; una función con `verify_jwt` on revisa rol y local y devuelve una **URL
  firmada de 60 s**; el PDF se muestra embebido, sin guardarse en el dispositivo; cada pedido queda en bitácora (quién,
  cuál clave, cuándo; sin contenido). Prueba de permisos con JWT real de cada rol (regla 4).
- La foto de la Bandeja usa el camino actual (`documents`, URL firmada de 3600 s). Bajarla a 300 s en esta pantalla.

## 4. «De foto por confirmar 1382»

### 4.1 Qué hay detrás (prod, 30-nov, la misma `inv_cola` que alimenta la tarjeta)

| Medida | Valor |
|---|---|
| Ítems · documentos · «proveedores» (texto libre de la foto) | 1382 · 436 · 163 |
| Estado | **«falta FE vencida»: 1382 (100 %)** · «recibo sin FE»: **0** |
| Por mes (ítems / documentos) | jun 13/3 · jul 224/65 · ago 365/108 · sep 297/106 · oct 306/98 · nov 177/56 |
| Últimos 30 días · últimos 7 | 186 · 0 |
| Sin cantidad o sin precio leídos | 321 (23 %) |
| Sin unidad leída | 276 (20 %) |
| Con código leído | 848 (61 %) |
| Descripciones distintas (proveedor + texto) | 1116 (casi no se repiten: no hay «aprender una vez») |

- **«Recibo sin FE» da 0** porque nadie marcó todavía un proveedor como «no emite FE» (`proveedor_compras_config` vacía).
- **La 209 (#401) saca las 1382:** todas son fotos anteriores al corte que esperaban una FE; con la 209 ni se ofrecen ni
  se pueden confirmar (el costo de esas compras sale de la FE histórica; confirmar la foto lo duplicaría).
  **El número baja a 0 al entrar la 209**, sin trabajo del dueño.

### 4.2 Para que no vuelva a crecer

1. **Hasta que entre la 209:** la fase 0 **oculta** la tarjeta de fotos (con una línea: «Las compras viejas toman el costo
   de su factura electrónica»). Nadie debería confirmar 1382 lecturas de foto a mano.
2. **Las fotos nunca son la cola principal.** Van a una pestaña aparte «Compras sin factura electrónica», por
   **documento** (foto a la izquierda, ítems a la derecha, igual que §3.1), agrupada por proveedor.
3. **Solo entran las de proveedores marcados «no emite FE»** (ficha del proveedor, 207). Una foto «falta FE» **espera**:
   si llega su FE, la foto se descarta sola para costos (la 208 ya reemplaza el movimiento); si vence, no pasa a la cola
   de costos sino a un aviso de F2 («este proveedor no mandó la FE: ¿no emite?») que se resuelve **una vez por
   proveedor**, no por ítem.
4. **Ventana:** por defecto, últimos **45 días**; lo anterior detrás de «ver anteriores».
5. **«No cuenta para costos»** por documento o por proveedor (gasto menor, compra única): sale de la cola con registro
   de quién y cuándo, reversible.

## 5. Aprendizaje y corrección

- **Qué se aprende** (ya lo hace la 208): proveedor (cédula) + código comercial + unidad → producto + factor, por local.
  Una decisión resuelve todas las líneas iguales, pasadas y futuras. **No se vuelve a preguntar.** v2 suma: lo aceptado
  por sugerencia queda con su **origen** (`regla`, `codigo`, `cabys`, `nombre`, `nuevo`, `manual`) para medir aciertos.
- **Corregir, tres casos:**
  1. **Producto o factor equivocado:** desde la línea (en la factura) o desde el producto en Costos → «Cambiar». Regla
     nueva; la anterior queda no vigente y sus movimientos «reemplazado» (mecanismo de la 208; nada se borra).
  2. **Me equivoqué y no sé cuál es:** «Deshacer» → la regla queda no vigente sin reemplazo y las líneas vuelven a la
     factura como pendientes. **Nuevo** (hoy no existe).
  3. **El producto está mal creado** (nombre, área, categoría, cuenta): «Editar producto». La unidad solo se cambia si
     no tiene compras; si tiene, se crea otro y se pasan las reglas. **Nuevo.** Unir dos productos duplicados: fase 2.
- **Deshacer inmediato:** tras «Aceptar las N sugeridas», aviso con «Deshacer» durante la sesión (aplica el caso 2 a
  ese lote).
- **Historial:** en cada producto, «de dónde sale» (proveedor, código, factor, quién y cuándo, origen de la sugerencia).

## 6. Impacto en esquema y multi-local

**Número: la próxima libre según orden de entrada a prod (D9)**; hoy sería la 210, pero no se fija acá (la 209 es de #401). Se reserva en `supabase/migraciones-reservadas.json` y
en ESTADO al abrir el PR de construcción, no en este PR de docs. Con firma del dueño (toca esquema; no toca plata de
caja).

| Pieza | Qué | Nota |
|---|---|---|
| `inv_linea_producto.origen_sugerencia` (columna, nullable) | de dónde salió la decisión | solo para medir; no cambia el cálculo |
| `_inv_factor_unidad(unidad_fe, unidad_producto)` | tabla de §2.2 como función inmutable | gemela de la de TS; prueba de contrato |
| `inv_facturas(local, dias)` | lectura: facturas con líneas pendientes y su avance | reemplaza a `inv_cola.grupos` en la pantalla |
| `inv_factura(comprobante)` | lectura: cabecera + líneas + estado + sugerencias 1–4 y 7 de cada línea | rol y local adentro (42501) |
| `inv_factura_aceptar(comprobante, lineas jsonb)` | escritura **atómica**: crea productos nuevos y reglas de la lista explícita, y sincroniza | misma lógica que `inv_linea_resolver`; idempotente por línea |
| `inv_linea_deshacer(regla)` | corrección caso 2 | owner, contador, manager de su local |
| `inv_producto_editar(...)` | corrección caso 3 | la unidad, solo sin movimientos |
| `inv_foto_omitidas` + `inv_foto_omitir(...)` | «no cuenta para costos» por documento o proveedor | §4.2.5 |
| `inv_fotos(local, dias)` | la pestaña de fotos por documento, con ventana | reemplaza a `inv_cola.fotos` en la pantalla |

- **No se reemplaza ninguna función de la 208 ni de la 209** (`inv_cola`, `inv_linea_resolver`, `inv_foto_confirmar`
  quedan tal cual): la migración de esta spec solo **agrega**. Así no depende de la guarda md5 de la 209 ni de su orden de entrada, y la
  vuelta atrás es borrar lo agregado. `inv_cola` queda sin uso en pantalla y se retira en una limpieza posterior.
- **208:** tablas, ledger, guarda de 3×, promedio de 90 días y avisos de precio se reutilizan sin cambios. **209:** sin
  cambios; la v2 la necesita solo para que el histórico entre a costos y las fotos viejas salgan.
- **Sin tablas nuevas para sugerencias:** se calculan al leer (reglas + catálogo); nada que quede viejo.
- **Multi-local:** todo lleva `location_id`; catálogo y reglas son por local (como la 208). Cuando entre Nosara, lo
  aprendido en un local se **ofrece** como sugerencia de confianza alta en el otro, pero se confirma por local (precios
  y presentaciones pueden diferir). Ninguna función asume un solo local.
- **Reutilizable:** `fe_comprobantes`/`fe_lineas` y su RLS · `_inv_norm`, `_inv_unidad`, `_inv_llave` · `inv_linea_resolver`
  · `inv_producto_crear` · `convertirLinea`, `guardaFactor`, `costoTexto` de `src/shared/fe/costos.ts` · la URL firmada de
  `src/shared/api/documents.ts` · `supplier_item_map` como semilla de sugerencias (solo lectura).
- **Guía SOP:** el PR de construcción actualiza la guía de Inventario en `docs/sop-app/` (o la crea si falta).

## 7. Opciones

| | A · Parche a la pantalla actual | **B · Por factura + sugerencia + un toque (recomendada)** | C · Automático total |
|---|---|---|---|
| Qué es | misma pantalla por línea; arregla el factor y suma un botón «ver factura» en ventana aparte | §2–§5 | el sistema crea productos y asocia solo; el dueño revisa después |
| Lo que tipea el dueño | casi lo mismo que hoy | nombre solo si quiere cambiarlo | nada |
| Ve la factura | sí, pero en otra ventana | sí, al lado | solo si entra a revisar |
| Riesgo | bajo; no resuelve la queja | medio; UI nueva + migración | alto: catálogo sucio (duplicados, unidades mal) que después alimenta recetas, stock y P&L |
| Esfuerzo | 1 día | fase 0: 1–2 días · fase 1: 3–4 días | parecido a B, más limpieza permanente |
| Migración | no | sí (fase 1) | sí |

**Recomendación: B.** C queda como evolución natural: cuando una sugerencia de un tipo acierte de forma sostenida, ese
tipo puede pasar a aplicarse solo (decisión futura con datos de `origen_sugerencia`).

## 8. Fases

| Fase | Qué entra | Migración | Lo ve el personal | Cuándo |
|---|---|---|---|---|
| **0 · Destrabar** | vista por factura con el comprobante al lado (lee `fe_comprobantes`/`fe_lineas` por RLS) · conversión por `UnidadMedida` (arregla el «1 gramos») · producto nuevo ya llenado y «Crear y asociar» de un toque · «Aceptar las N sugeridas» como llamadas en fila a las funciones de la 208 (cada línea es su propia transacción; si una falla, se frena y lo dice) · tarjeta de fotos oculta | **no** | sí → validación física del dueño | esta semana |
| **1 · Base** | migración nueva: funciones de §6 (aceptación atómica, deshacer, editar producto, origen de la sugerencia) · sugerencias 2–4 y 7 en la base · pestaña «Compras sin FE» por documento con ventana y «no cuenta» | **próxima libre** (firma) | sí | semana siguiente; después de la 209 |
| **2 · Catálogo** | semilla del catálogo desde las planillas de inventario de barra y cocina (carga revisada por el dueño, nunca automática) · unir duplicados · sugerencia entre locales | datos en prod (firma) | sí | con F4a |
| **3 · PDF (opcional)** | el script de correo manda también el PDF; la Edge lo guarda; `pdf_path`; URL firmada de 60 s (§3.2) | sí + Edge + script | sí | solo si tras la fase 0 el dueño todavía lo pide |

Dependencias: fase 0, ninguna (sirve con o sin la 209). Fase 1 después de la 209 para medir con el histórico cargado.

## 9. Criterios de aceptación y plan de pruebas

### 9.1 Criterios (medibles)

| # | Criterio | Meta | Cómo se mide |
|---|---|---|---|
| A1 | Líneas de FE con **alguna** sugerencia completa (producto o producto nuevo + factor) | ≥ 95 % | sobre la muestra real y sobre el histórico cuando entre la 209 |
| A2 | Sugerencias **aceptadas sin cambios** por el dueño | ≥ 80 % en las primeras 20 facturas | `origen_sugerencia` contra lo que se guardó (fase 0: conteo en la validación) |
| A3 | Líneas por `Kg`, `g`, `L`, `mL` con el factor correcto sin tocarlo | 100 % | prueba de tabla + muestra real (23 de 23 líneas `Kg`) |
| A4 | Nunca se propone «1» para un par de unidades sin fila | 0 casos | prueba unitaria; mutación: volver al «1» por defecto → cae |
| A5 | Toques para una factura de 10 líneas ya sugeridas | ≤ 3 (abrir, aceptar, siguiente) | recorrido en staging |
| A6 | Toda línea se resuelve con la factura visible | 100 % de las pantallas de asociación | recorrido por rol |
| A7 | Segunda factura del mismo proveedor: líneas ya vistas, sin preguntar | 100 % | prueba con dos facturas ficticias |
| A8 | «De foto por confirmar» en la pantalla principal | 0 (fase 0: oculta; con la 209: sin ítems) | consulta de solo lectura |
| A9 | Deshacer devuelve la línea a pendiente y saca su movimiento del costo | sí, sin borrar filas | batería SQL |
| A10 | Cajero, salonero y `anon` no ven facturas ni costos; el manager, solo su local | 42501 o vacío | JWT real por rol, `begin read only` |
| A11 | F3 a 8 semanas (meta de la spec madre): líneas asociadas solas | > 90 % | reglas vigentes ÷ líneas |

### 9.2 Plan de pruebas

- **Unitarias (vitest):** tabla de conversión (una fila por caso, incluidos los vacíos) · limpieza del nombre · similitud
  (casos ficticios: acentos, plural, orden de palabras, falso amigo) · llave en TS = `_inv_llave` en SQL (contrato).
- **Render:** vista de factura con datos ficticios (dos paneles, estados ✓ 💡 ✏️, teléfono) · «Aceptar las sugeridas» manda
  exactamente la lista visible.
- **SQL (migración nueva, con ROLLBACK):** aceptación atómica (una línea inválida → no queda nada) · idempotencia (aceptar dos veces
  no duplica movimientos) · deshacer · editar producto con y sin compras · permisos por rol y local · mutaciones
  (`mutar_bateria.py`): quitar el chequeo de local, permitir cambiar unidad con compras, aceptar una línea no enviada.
- **Staging:** cargar XML ficticios v4.4 (kg, Unid, servicio, NC, con descuento, en dólares) y recorrer por rol con
  `satori-verificar`. **Prod, solo lectura:** repetir §1.2 y §4.1 antes y después.
- **Validación física del dueño:** 5 facturas reales, cronómetro y conteo de sugerencias aceptadas sin cambios (A2, A5).
- **No se prueba acá:** el XSD de Hacienda (confirmar nodos de §1.1 al construir) ni facturas v4.3 (la muestra es 100 %
  v4.4; el histórico de la 209 puede traer v4.3).

## 10. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación | ¿Firma? |
|---|---|---|---|---|
| D1 | Rumbo del rediseño | A parche · B por factura + sugerencia · C automático total | **B** | sí (dirección) |
| D2 | Fase 0 esta semana, sin migración | sí · esperar a la migración | **sí** | OK de merge + validación física |
| D3 | Unidad de los productos que vienen por «Unid» | «ud» con factor 1 (el contenido se carga con las recetas) · pedir el contenido siempre | **«ud» con factor 1** | sí |
| D4 | Fotos en la cola de costos | solo proveedores «no emite FE», 45 días, por documento · todas como hoy | **solo «no emite FE»** | sí |
| D5 | Tarjeta de fotos hasta la 209 | ocultarla · dejarla | **ocultarla** | no (va con D2) |
| D6 | PDF del proveedor | no por ahora (comprobante dibujado desde el XML) · ingerirlo (fase 3) | **no por ahora**; se revisa tras la fase 0 | solo si se elige ingerirlo |
| D7 | Catálogo inicial | se arma solo al aceptar facturas · semilla desde las planillas de inventario (fase 2) · las dos | **las dos**: arranca con las facturas y la semilla entra revisada | sí para la carga a prod |
| D8 | Migración nueva | reservar y construir tras la 209 · no | **sí** | sí (esquema) |

### 10.1 Lo que decidió el dueño (30-nov ~14:30 CR, firmado en el chat)

| # | Decisión |
|---|---|
| D1 | **B**: por factura + sugerencia + un toque |
| D2 | **Fase 0 esta semana, sin migración** (OK de merge + validación física) |
| D3 | «Unid» → **«ud» con factor 1**; el contenido en g o litro solo cuando la receta lo pida |
| D4 | Fotos en costos: **solo proveedores «no emite FE», últimos 45 días, por documento** (va con la migración nueva) |
| D5 | Hasta que entre la 209: **ocultar** la tarjeta «De foto por confirmar» |
| D6 | PDF: **no por ahora** (comprobante dibujado desde los datos) |
| D7 | Catálogo inicial: **desde planillas + facturas**; la carga a prod va aparte y con firma |
| D8 | **Migración nueva después de la 209** (no es parte de la Fase 0) |

Construcción de la Fase 0: rama `claude/lineas-costos-v2-f0` (PR en borrador).

## 11. Qué queda afuera

Stock y conteo (F4) · recetas y contenido por unidad (F5) · P&L · cambios a la ingesta, la Bandeja, la Caja o el cruce
de F2 · el aviso «este proveedor no mandó la FE» (se anota como pedido para F2) · aplicar sugerencias sin que nadie las
vea (opción C).

### 10.2 Decisión adicional del dueño (30-nov-2026)

| # | Decisión |
|---|---|
| D9 | **Numeración por orden de entrada a prod:** la primera migración que llegue a prod entre Líneas y costos v2 y el Recetario toma la 210 y la siguiente la 211. El número se reserva en `supabase/migraciones-reservadas.json` al abrir el PR de construcción, no en esta spec. |

## Decisiones del dueño (30-nov-2026)

- D1 · B: por factura + sugerencia + un toque · firmada por chat
- D2 · Fase 0 esta semana, sin migración · firmada por chat
- D3 · «Unid» → «ud» con factor 1 · firmada por chat
- D4 · Fotos en costos: solo proveedores «no emite FE», 45 días, por documento · firmada por chat
- D5 · Ocultar la tarjeta «De foto por confirmar» hasta la 209 · firmada por chat
- D6 · PDF del proveedor: no por ahora · firmada por chat
- D7 · Catálogo inicial desde planillas + facturas; la carga a prod aparte y con firma · firmada por chat
- D8 · Migración nueva después de la 209, fuera de la Fase 0 · firmada por chat
- D9 · Numeración por orden de entrada a prod (la primera que llegue toma 210, la siguiente 211; se reserva al abrir el PR de construcción) · firmada por chat
