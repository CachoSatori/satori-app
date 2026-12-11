# SPEC — «Recetario interactivo» para cocina y barra

> **Clase:** SPEC de INVESTIGACIÓN / DECISIÓN. **No autoriza código**: cada fase se construye con la firma del dueño
> sobre sus decisiones (§14). **Fecha:** 2026-11-30. **Base:** `main` `3ce6b56` (mig 209 en prod).
> **Desarrolla** el §8 (F5, «Recetas con costo») de [SPEC-compras-stock-costos](../inventario/SPEC-compras-stock-costos.md)
> en su mitad **operativa** (la ficha que usa el personal) y deja enganchada la mitad de **costo**. El motor de consumo
> teórico (ventas × receta → stock) **no** es parte de esta spec.
> Mediciones: prod en SOLO LECTURA el 30-nov (conteos) y el archivo de muestra del recetario (solo forma y conteos).
> **Ningún nombre de receta, ingrediente, cantidad ni precio real aparece acá: todos los ejemplos son ficticios.**

## 0. En corto

- **El pedido del dueño (30-nov):** que cocina y barra tengan el recetario estándar **dentro de la app**, lo puedan
  **ver y editar**, y deje de ser un archivo aparte.
- **Qué hay hoy en la app:** una pestaña «Recetas» en Inventario, solo para owner y manager, pensada para costo (producto
  → ingredientes con merma). **No tiene** pasos, foto, alérgenos, puntos críticos, versiones, local ni área, y está
  prácticamente vacía (§1.2). El personal de cocina y barra **no entra** a Inventario.
- **Recomendación: Opción B (§11):** módulo propio **«Recetario»** con tablas nuevas `inv_receta*`. La ficha guarda
  **cantidades y texto, nunca plata**: el costo es una lectura aparte, solo para gerencia, que sale de «Líneas y costos».
- **Fase 0 (no es esta semana; arranca cuando termine Líneas y costos, D2):** una migración chica + importación de las fichas existentes + vista de línea (buscar,
  filtrar, ficha, paso a paso, escalar, imprimir, lectura sin red). Edita gerencia. El personal propone cambios con
  aprobación en la Fase 1.
- **Tres cosas que hay que saber antes de decidir:**
  1. En prod hay **0 usuarios activos con rol `cocina`** y 1 de barra: sin cuentas, nadie de cocina puede abrirlo (D3).
  2. El recetario de muestra nombra insumos que son **preparaciones de la casa** (salsas, bases, arroz) y que **no
     tienen ficha propia** en el archivo: se importan como sub-recetas «por completar» (§8.2).
  3. El catálogo de productos (`inv_productos`) sigue **vacío**: el costo por ficha recién aparece cuando el insumo se
     liga a un producto (Fase 2). La ficha operativa no depende de eso.

## 1. De dónde partimos

### 1.1 Qué hay en el código

| Pieza | Dónde | Qué hace | Alcance |
|---|---|---|---|
| `recipes` | `0095_drift_baseline.sql` | `product_name` (llave contra `product_map.nombre`), rinde, notas | sin local, sin versión, sin área |
| `recipe_ingredients` | ídem | receta → `ingredients` con cantidad, unidad y merma | sin sub-recetas |
| `ingredients` | ídem + 017 | nombre, unidad libre, stock, `cost_per_unit` **cargado a mano** | catálogo viejo, único para todos los locales |
| RLS | 069 | escriben `recipes` y `recipe_ingredients` solo owner y manager | — |
| `InvRecetas.tsx` | `src/modules/inventario/` | elegir un producto vendido, sumarle ingredientes, ver costo teórico | owner y manager |
| `InvFoodCost.tsx` · `depletion.ts` | ídem | food cost y descuento de stock por venta con el costo a mano | owner, manager, contador |
| `inv_productos`, `inv_movimientos`, `inv_costos()` | mig 208 | catálogo de lo que se **compra**, por local, y su costo de referencia (promedio 90 días) | owner, contador, manager de su local |
| `pos_productos`, `pos_ventas_productos()` | mig 198 | catálogo de lo que se **vende**, por `(local, codigo)` | gerencia |
| `sops` + `SopLector.tsx` | `src/modules/sops/` | documentos para el personal, con impresión por `window.print()` | todo el personal |
| `src/shared/offline/` (`cache.ts`, `idb.ts`) | — | lectura con caché en IndexedDB cuando no hay red | caja y propinas |
| `xlsx` | `package.json` | ya es dependencia: se puede leer una planilla en el navegador | — |

### 1.2 Medido en prod (30-nov, solo lectura, solo conteos)

| Medida | Valor |
|---|---|
| `recipes` · con al menos una línea · `recipe_ingredients` | 2 · 0 · 0 |
| `ingredients` (unidades sin normalizar) | 47 |
| `inventory_movements` de tipo `sale_deduction` | 0 (el motor viejo nunca descontó) |
| `inv_productos` | 0 |
| `pos_productos` | 705 |
| Locales | 2 |
| Perfiles activos con rol `cocina` · `barman` o `barback` | **0 · 1** |
| Ledger de migraciones | 209 |

**Conclusión:** no hay datos que migrar del módulo viejo (coincide con la decisión P5 del 27-nov: empezar de cero).

### 1.3 El recetario de muestra (forma, no contenido)

| Medida | Valor |
|---|---|
| Fichas · categorías | 47 · 7 |
| Líneas de ingrediente · por ficha | 312 · de 2 a 12 |
| Nombres de ingrediente distintos · usados en 5 fichas o más · usados en una sola | 122 · 15 · 75 |
| Ingredientes que parecen preparación de la casa (sin ficha propia en el archivo) | ~31 nombres, ~69 usos |
| Unidades | gramos casi todo; «unidad» y «hoja» en pocas; 3 líneas sin unidad; 4 cantidades escritas como texto |
| Pasos por ficha · puntos críticos por ficha | de 1 a 5 · de 0 a 3 (9 fichas sin ninguno) |
| «Método de cocción» | texto libre: 22 variantes |
| Tiempos | texto («N min»); un tercio vacío |
| Porción | casi siempre el mismo valor: no sirve como rinde |
| Alérgenos | texto libre con 5 valores distintos; 8 fichas vacías |
| Fotos dentro del archivo | 0 (las fotos están aparte) |

Lectura: el archivo es **bueno para leer y malo para calcular**. La importación (§8) tiene que normalizar unidades,
tiempos y alérgenos, y **una persona de cocina revisa cada ficha antes de publicarla**. Los alérgenos no se publican
sin esa revisión (§2.6).

### 1.4 Qué se reutiliza y qué falta

| Se reutiliza | Para qué |
|---|---|
| `inv_productos`, `inv_costos()` (208) y lo que sume la v2 de Líneas y costos | costo vivo por insumo, sin duplicar catálogo |
| `pos_productos`, `pos_ventas_productos()` (198) | precio de venta y unidades vendidas por código |
| `puede_ver_local`, `mis_locales` (091) · `_fe_rol_compras`, `_fe_puede_local` (207) | permisos por local y «solo gerencia» para costos |
| `cachedFetch` e `idb.ts` | lectura sin red |
| Patrón de `SopLector` y de los reportes (`window.print()` + CSS de impresión) | PDF sin dependencia nueva |
| Patrón de la 208: «una regla nueva deja la anterior no vigente», tablas que solo insertan, guarda de «ya existe» | versiones inmutables |
| `cuadrosNumericos` | cuadros de cantidad que no guardan basura |
| `xlsx` | importar la planilla desde la pantalla, sin que el archivo pase por el repo |

| Falta (se construye) | Fase |
|---|---|
| Receta con área, categoría, versión, pasos, PCC, alérgenos, foto y variante por local | 0 |
| Glosario de insumos de receta (el «ingrediente» como lo nombra la cocina) | 0 |
| Sub-recetas con rinde | 0 |
| Vista de línea, paso a paso, escalar, imprimir, caché | 0 |
| Permisos por persona (quién propone, quién aprueba), propuestas, diff | 1 |
| Insumo → producto del catálogo por local, costo vivo, enlace con el código del PoS | 2 |
| Recetario de barra, fichas técnicas 2027, ficha de salón | 3 |

**Qué pasa con lo viejo:** `recipes`, `recipe_ingredients`, `ingredients`, `InvRecetas`, `InvFoodCost` y `depletion.ts`
**no se tocan** en las fases 0 y 1. En la Fase 2 la pestaña «Recetas» de Inventario pasa a abrir el Recetario con la
capa de costo; las tablas viejas se retiran con la spec del motor de consumo (F5), no acá.

## 2. Modelo de datos

Prefijo `inv_receta*` (el que ya adelantó el §8 de la spec madre). **Ninguna tabla de este modelo tiene una columna de
plata**: por eso el personal puede leerlas por RLS sin riesgo de ver costos.

### 2.1 Tablas

| Tabla | Una fila es | Columnas principales |
|---|---|---|
| `inv_recetas` | una receta (identidad estable) | `id` · `nombre` · `area` (`cocina`, `sushi`, `barra`) · `tipo` (`plato`, `preparacion`) · `categoria_id` · `activa` · `id_origen` (de dónde se importó, para no duplicar) |
| `inv_receta_categorias` | una categoría del recetario | `id` · `area` · `nombre` · `orden` (las 7 de cocina se cargan en la importación; barra define las suyas) |
| `inv_receta_versiones` | una versión de una receta, para la **base** o para **un local** | `id` · `receta_id` · `location_id` (null = base) · `numero` · `estado` · `vigente_desde` · cabecera (§2.2) · `pasos` jsonb · `pcc` jsonb · `alergenos` text[] · `foto_path` · `nota_cambio` · quién y cuándo (creó, envió, resolvió) |
| `inv_receta_lineas` | un ingrediente de una versión | `version_id` · `orden` · `insumo_id` **o** `subreceta_id` (exactamente uno) · `cantidad` · `unidad` · `escala` (bool) · `nota` («en juliana», «para decorar») |
| `inv_receta_insumos` | un ingrediente como lo nombra la cocina, **común a todos los locales** | `id` · `nombre` · `unidad_base` (`g`, `ml`, `ud`) · `alergenos` text[] · `activo` |
| `inv_receta_local` | qué recetas se hacen en qué local | `receta_id` · `location_id` · `activa` |
| `inv_receta_permisos` (Fase 1) | lo que una persona puede hacer en el recetario | `profile_id` · `location_id` · `area` · `nivel` (`propone`, `aprueba`) |
| `inv_insumo_producto` (Fase 2) | insumo → producto comprado, **por local** | `location_id` · `insumo_id` · `producto_id` · `factor` (unidades base del insumo por unidad del producto) · `rendimiento` (0–1) · vigencia como en la 208 |
| `inv_receta_pos` (Fase 2) | código del PoS → receta, **por local** | `location_id` · `pos_codigo` (único por local) · `receta_id` · `porciones` (default 1) |

Por qué un **glosario de insumos** en vez de ligar la línea directo a `inv_productos`: el catálogo de compras es por
local y hoy está vacío; la receta base es común. Con el glosario, la receta se carga hoy, y cada local liga **una vez**
cada insumo a su producto (122 decisiones, no 312), igual que «Líneas y costos» aprende una vez por proveedor y código.

### 2.2 Cabecera de la versión

`metodo` (lista corta por área + «otro»: en cocina, método de cocción; en barra, técnica) · `prep_min` y `coccion_min`
(enteros, minutos; null = no aplica) · `rinde_cantidad` + `rinde_unidad` (un plato: «1 porción»; una preparación:
«900 g», «1,5 litros») · `porcion_texto` (lo que dice la ficha de hoy) · `presentacion` (vajilla o cristalería) ·
`decoracion` (emplatado o garnish) · `notas`.

`pasos`: lista ordenada de `{ texto, minutos? }`. `pcc`: lista de `{ texto, limite? }` («Mantener a menos de 5 °C»).
Van como jsonb porque siempre se leen enteros y la versión publicada no cambia; el diff se hace en el cliente (§5.3).

### 2.3 Versiones y estados

```
borrador → propuesta → publicada → (reemplazada por la siguiente publicada)
                 ↘ rechazada (con motivo)
```

- **Una versión publicada no se edita ni se borra** (disparador como el de `inv_movimientos`): cambiar una receta es
  publicar otra versión. Así cada costo y cada venta pueden usar la versión que regía ese día (decisión del 30-nov en el
  §8 de la spec madre).
- **Vigente** = la publicada con mayor `vigente_desde` que no sea futura. `vigente_desde` puede ser una fecha por venir
  (cambio de carta el lunes): hasta ese día se sigue viendo la anterior, con el aviso «cambia el lunes».
- A lo sumo **un borrador o propuesta abierta por persona y receta**; al publicar una, las otras abiertas quedan marcadas
  «hechas sobre una versión anterior» y muestran el diff contra la nueva antes de poder enviarse.
- `numero` crece por receta y por ámbito (base o local): «v4», «v2 · Local B».

### 2.4 Receta base y variante por local

- La **base** (`location_id` null) es el estándar de la marca. Una **variante** es una versión completa con
  `location_id`: copia de la base a la que el local le cambia lo que necesita.
- **Qué ve un local:** si tiene variante vigente, la variante; si no, la base. Solo si la receta está en
  `inv_receta_local` para ese local.
- **Cuando la base cambia**, cada variante muestra a quien aprueba: «La base cambió (v5). Ver diferencias» → mantener
  la variante, o rehacerla desde la base nueva. Nunca se mezcla sola.
- **Por qué copia completa y no «solo las diferencias»:** la ficha se lee entera sin red y sin calcular nada; el diff
  contra la base ya muestra en qué se aparta. Un modelo por diferencias obliga a resolver choques en cada lectura.
- **Arranque:** el recetario de muestra es de un local. Se importa como **base** y queda activo en ese local; el otro
  local lo activa receta por receta (o crea su variante) cuando su jefe lo revise (D5).

### 2.5 Sub-recetas

- Una línea apunta a un insumo **o** a una receta de `tipo = 'preparacion'` (salsas, bases, arroz, despiece).
- La preparación declara su **rinde** («esta receta da 900 g»); la línea del plato pide «30 g». Costo de la línea =
  costo de la tanda ÷ rinde × cantidad (Fase 2).
- **Sin ciclos:** al guardar se recorre el árbol; una preparación no puede contenerse a sí misma. Profundidad máxima 4.
- El **despiece de pescado** (decisión del 30-nov) es una preparación cuyo rinde es el peso usable: entra con este
  mismo mecanismo, sin tabla aparte.
- En la ficha, la línea de sub-receta es un enlace: se toca y abre la preparación, con «volver al plato».

### 2.6 Alérgenos

- Lista **cerrada** (los 14 de declaración obligatoria que usa la norma europea, más «ninguno»): no texto libre.
- Dos fuentes: los que **declara** la versión y los que **se derivan** de sus insumos y sub-recetas
  (`inv_receta_insumos.alergenos`). La ficha muestra la **unión**. Si la derivada trae uno que la versión no declara,
  quien aprueba ve el aviso y no puede publicar sin resolverlo (agregarlo o corregir el insumo).
- Una ficha importada **no muestra alérgenos como confirmados** hasta que alguien con nivel «aprueba» los revisa: hasta
  entonces dice «Alérgenos: por confirmar». Preferimos «por confirmar» antes que un dato equivocado en la línea.

### 2.7 Foto

- Bucket privado nuevo **`recetario-fotos`** (no se mezcla con `documents`, que tiene facturas). Ruta:
  `<base|local>/<receta_id>/<version_id>.webp` + miniatura `…_m.webp`.
- El cliente la achica antes de subir (lado mayor 1600 px, ~300 KB; miniatura 400 px). Límite del bucket: 2 MB,
  solo imágenes.
- **Lectura:** política de Storage para usuarios activos con rol de personal o gerencia; se pide con URL firmada corta
  (300 s) y se guarda en el dispositivo para leerla sin red (§6.5). `anon`: nada.
- **Escritura:** quien puede guardar un borrador de esa receta (§3). La foto es parte de la versión: cambiarla es una
  versión nueva (queda en el historial quién la cambió).
- Las fotos del recetario actual vienen aparte del archivo: se suben en la revisión de la importación (§8).

### 2.8 Unidades

- **De receta:** `g`, `ml`, `ud`, `hoja`, `oz`, `dash`, `cdta`, `cda`, `pizca` y «a gusto» (sin cantidad).
- **Base del insumo** (para costo): `g`, `ml`, `ud`. Tabla fija de conversión en un solo lugar (función pura en TS y su
  gemela en SQL, con prueba de contrato): `oz` → **30 ml** en recetas (D-G23-7, 7-dic; la onza de compras sigue en 29,5735 ml en `conversiones.ts`) · `cdta` → 5 ml · `cda` → 15 ml · `dash`, `pizca` y «a gusto»
  **no costean** (se muestran, valen cero en el costo y la ficha de gerencia lo dice). Par sin fila: se pide, nunca «1».
- Mostrar: 1 000 g o más se escribe en kg; 1 000 ml o más, en litros. Guardar: siempre en la unidad cargada.

## 3. Quién ve y quién edita

Roles que existen hoy: `owner`, `contador`, `manager`, `cajero`, `salonero`, `barman`, `barback`, `runner`, `cocina`,
`proveedor`. **No se agrega ningún rol**: el «jefe» de cocina o de barra es una persona con una fila en
`inv_receta_permisos` (Fase 1), no un rol nuevo.

| Quién | Ve fichas | Ve costos | Edita | Publica |
|---|---|---|---|---|
| `cocina` | cocina y sushi, de su local | **no** | Fase 1: propone, si tiene nivel `propone` | no |
| `barman`, `barback` | barra, de su local | **no** | ídem | no |
| Persona con nivel `aprueba` (jefe de cocina o de barra) | su área y local | **no** | sí | sí: **variante de su local** |
| `manager` | todas las áreas de su local | sí (Fase 2) | sí | sí: variante de su local |
| `owner` | todo | sí | sí | sí: **base** y cualquier local |
| `contador` | todo, solo lectura | sí | no | no |
| `salonero`, `runner`, `cajero` | Fase 3 (D8): «ficha de salón» (foto, descripción, alérgenos; sin cantidades ni pasos) | no | no | no |
| `proveedor`, `anon` | nada | no | no | no |

- **La base la publica solo el owner** (D4): es el estándar de la marca y afecta a los dos locales.
- **Quien propone no aprueba lo suyo**, salvo owner y manager (que ya son la autoridad): dos personas distintas en cada
  cambio que hace el personal.
- **Costos:** no están en estas tablas. Salen de `inv_receta_costos()` (§7), que exige `_fe_rol_compras()` y
  `_fe_puede_local()`: los mismos que ven «Líneas y costos». El precio de venta tampoco se muestra al personal.
- **Prueba de permisos:** con un usuario real de cada rol o su JWT en `begin read only` (regla 4); «Ver como» no sirve.

### 3.1 Cuentas (lo que hoy traba a cocina)

Hoy no hay ningún usuario activo de cocina. Dos caminos, que se combinan (D3):

- **Cuenta de estación:** una cuenta con rol `cocina` (o `barman`) por local y área, que vive abierta en la tablet de la
  línea. **Solo lee.** No tiene nivel `propone`.
- **Cuenta personal:** la de cada jefe o cocinero que propone o aprueba (alta por Admin, como cualquier empleado). El
  historial siempre lleva nombre.

La clave de la cuenta de estación la carga el dueño o el manager en la tablet; nunca viaja por chat ni queda en el repo.

## 4. Vista de línea (tablet y teléfono)

Módulo propio **«Recetario»** en `/recetario`, grupo «Equipo», visible para `cocina`, `barman`, `barback`, `manager`,
`owner` y `contador`. No va dentro de Inventario (el personal no entra ahí).

### 4.1 Lista

- Arriba: **buscador** (por receta o por ingrediente; sin acentos ni mayúsculas; busca también dentro de sub-recetas) y
  **categorías** como botones grandes que filtran. Selector de área solo si la persona ve más de una.
- Tarjetas con miniatura, nombre, categoría y alérgenos como etiquetas. Preparaciones en su propia categoría.
- Todo se filtra en el dispositivo sobre lo ya bajado: responde al instante y anda sin red.

### 4.2 Ficha

- **Tablet horizontal:** dos columnas fijas: ingredientes a la izquierda, procedimiento a la derecha; foto y cabecera
  arriba. **Teléfono:** una columna: cabecera → ingredientes → pasos → PCC.
- **Siempre a la vista:** alérgenos (etiquetas de color) y **puntos críticos** en un recuadro que no se confunde con
  los pasos.
- Letra grande (mínimo 18 px de cuerpo, cantidades en negrita), contraste alto, botones de 56 px o más (manos mojadas o
  con guantes), sin nada que dependa de pasar el cursor.
- Tocar un ingrediente lo **tilda** (mise en place); el tilde vive en la pantalla, no se guarda.
- Pie: «v4 · vigente desde 02-dic · variante Local B». Si hay red y existe una versión más nueva que la guardada:
  «Hay una versión nueva» → tocar para actualizar (nunca cambia sola mientras alguien cocina).

### 4.3 Modo «paso a paso»

- Un paso por pantalla, letra muy grande, «Anterior» y «Siguiente» a todo el ancho; contador «2 de 5».
- Los ingredientes quedan en un panel que se abre desde el borde; los PCC del plato aparecen en el paso que los nombra
  o, si no se sabe cuál, antes del primero.
- Pantalla siempre encendida mientras el modo está abierto (API de «wake lock»; si el navegador no la tiene, se avisa
  una vez). Si el paso trae `minutos`, botón «Iniciar reloj» con aviso sonoro (sin enviar nada a ningún lado).

### 4.4 Escalar porciones

- Botones «½ · 1 · 2 · 3 · otra». En una **preparación** se puede escalar además por rinde: «quiero 2,5 kg» → factor.
- Función pura, sin tocar la base: cantidad × factor, redondeo por unidad (g y ml: entero, y un decimal bajo 10;
  `ud` y `hoja`: fracciones legibles «1 ½»). Las líneas con `escala = false` (sal de una fritura, aceite para freír) no
  se multiplican y lo dicen. **Los tiempos no se escalan**: cartel «los tiempos son de la receta original».
- Mientras hay un factor distinto de 1, franja fija de color: «Escalada ×2». Imprimir la respeta y lo escribe.

### 4.5 Barra

Misma pantalla; cambian las etiquetas («Técnica», «Cristalería», «Garnish») y las unidades por defecto (`oz`, `ml`,
`dash`). Categorías por tipo de cóctel de la carta (autor, clásicos, sin alcohol), como ya decidió el dueño para su
recetario de barra.

## 5. Edición, propuestas y aprobación

### 5.1 Editor

- Mismo orden que la ficha. Ingrediente: se escribe y se elige del glosario o de las preparaciones; si no existe, «Crear
  insumo» pide nombre y unidad base (y alérgenos). Cantidades con `cuadrosNumericos`. Pasos y PCC: listas que se
  reordenan con botones subir y bajar (no arrastrar: en tablet falla).
- Guarda el borrador solo cada pocos segundos en el servidor; sin red, el borrador queda en el dispositivo y **«Enviar»
  se apaga** hasta que vuelva (no se encolan propuestas: evita publicar algo viejo).
- «Nota del cambio» obligatoria al enviar («bajamos la salsa a 20 g»).

### 5.2 Flujo

| Paso | Quién | Qué pasa |
|---|---|---|
| Proponer | persona con nivel `propone` | crea un borrador desde la vigente, lo edita y lo **envía** |
| Aviso | — | quien aprueba ve «N propuestas» en el Recetario (sin correo ni push en esta fase) |
| Revisar | nivel `aprueba`, manager u owner | ve el **diff** contra la vigente; aprueba (con fecha de vigencia, por defecto «ahora») o **rechaza con motivo** |
| Publicar | el servidor, en una transacción | la propuesta pasa a publicada; la anterior queda en el historial |
| Enterarse | la línea | la ficha muestra «Hay una versión nueva» y, la primera vez que se abre, «Qué cambió» en 2 o 3 renglones |

Owner y manager pueden editar y publicar en un paso (Fase 0), siempre como versión nueva con nota.

### 5.3 Historial y diff

- En cada ficha, «Historial»: lista de versiones con quién, cuándo, nota y estado; se puede abrir cualquiera (solo
  lectura) y **comparar dos**.
- Diff, función pura en el cliente: cabecera campo por campo · ingredientes emparejados por insumo o sub-receta
  (agregado, quitado, cantidad «30 g → 20 g», orden) · pasos y PCC por posición con las palabras cambiadas marcadas ·
  alérgenos agregados o quitados **resaltados aparte** · foto «cambió».
- «Volver a esta versión» = crear una propuesta nueva con ese contenido (nunca se «despublica»).

## 6. Sin red

- **Una lectura trae todo:** `recetario_fichas(p_local)` devuelve las versiones vigentes del local (cabecera, líneas con
  nombre de insumo, pasos, PCC, alérgenos, ruta de foto) y una `marca` (hash). Medio centenar de fichas pesa menos que
  una foto.
- Se guarda con `cachedFetch` (red primero; sin red, lo guardado al instante). La pantalla dice de cuándo es lo que se
  ve si no hay red: «Sin conexión · guardado hoy 11:40».
- **Fotos:** al bajar las fichas se bajan las miniaturas; la foto grande, la primera vez que se abre cada ficha. Se
  guardan por ruta (no por URL firmada, que cambia) en IndexedDB, con tope de espacio y limpieza de las versiones que
  ya no rigen.
- **Sin red no se edita ni se aprueba** (solo borrador local, §5.1). Leer, buscar, filtrar, paso a paso, escalar e
  imprimir andan completos.
- Al cerrar sesión se **borra** lo guardado del recetario en ese dispositivo (las recetas son secreto del negocio).
- Límite conocido: lo guardado puede quedar viejo si la tablet pasa días sin red; por eso el pie muestra versión y
  fecha, y el aviso «Hay una versión nueva» aparece apenas hay conexión.

## 7. Costo vivo y enlace con el PoS (Fase 2, solo gerencia)

- **Insumo → producto, por local** (`inv_insumo_producto`): «el insumo *Ejemplo A* (ficticio) es el producto *Ejemplo A
  (paquete)* del catálogo; un paquete = 1 000 g; rendimiento 100 %». Acá se resuelve lo que dejó abierto la D3 de
  Líneas y costos v2 («el contenido en g o litro, solo cuando la receta lo pida»). Se decide **una vez por insumo y
  local**; la pantalla sugiere por nombre parecido (la misma función de similitud de la v2).
- **Costo de la ficha** = Σ por línea: cantidad en unidad base ÷ `factor` ÷ `rendimiento` × costo de referencia del
  producto (el de `inv_costos`: promedio de 90 días; si no hay, último; si no, manual). Sub-receta: costo de su tanda ÷
  rinde × cantidad. **No se guarda**: es una lectura (`inv_receta_costos(p_local)`), así que cuando llega una factura
  con otro precio, la ficha muestra el costo nuevo sin que nadie toque la receta.
- **Nunca cero por faltante:** una línea sin producto ligado o sin precio deja la ficha en «costo incompleto: faltan 2
  insumos» y muestra el parcial como parcial. Se listan los insumos más usados sin ligar, para ligar primero esos.
- **Enlace con el PoS** (`inv_receta_pos`, por local): código de venta → receta. Sugerido por nombre contra
  `pos_productos`; lo confirma gerencia. Con eso, por plato: precio neto del PoS, costo teórico, **margen y % de costo**,
  y aviso cuando cruza el umbral que fije el dueño. Un código sin receta y una receta sin código quedan listados.
- **Costo teórico contra venta:** unidades vendidas (`pos_ventas_productos`) × costo de la versión vigente ese día,
  por período. Es **informativo y gerencial**; no mueve stock ni escribe en el ledger (eso es el motor de F5).
- Capa de gerencia sobre la misma ficha: botón «₡ Costos» que solo existe para quien puede; abre costo por línea, por
  porción, margen y evolución. La impresión para el personal **no tiene esos datos en la página** (no es un «ocultar»
  con estilos: no se piden al servidor).

## 8. Importación inicial

### 8.1 Principio

**El archivo nunca pasa por el repo.** Se sube desde la pantalla «Importar» (solo owner), se lee en el navegador con
`xlsx`, se muestra el resultado y recién entonces se guarda. En el repo va el lector (código y pruebas con una planilla
**ficticia**), no los datos.

### 8.2 Recetario actual (una hoja por ficha + índice)

1. **Leer** cada hoja: cabecera, tabla de ingredientes, procedimiento, PCC.
2. **Normalizar:** tiempos a minutos · método a la lista (lo que no calza queda en «otro» con el texto) · alérgenos a la
   lista cerrada (lo que no calza se marca) · unidades a la lista (las vacías se marcan) · cantidades de texto se marcan.
3. **Glosario:** un insumo por nombre distinto (sin acentos ni mayúsculas); la pantalla junta los parecidos y pregunta
   «¿son el mismo?» antes de crear dos.
4. **Preparaciones:** los nombres que parecen preparación de la casa se proponen como **sub-recetas vacías «por
   completar»** (tipo `preparacion`, sin líneas ni rinde). El plato ya queda ligado; cocina completa la preparación
   después. Quien importa confirma la lista (es una propuesta, no una adivinanza que se aplica sola).
5. **Informe antes de guardar:** fichas leídas, líneas, insumos nuevos, lo marcado para revisar. Nada se guarda si la
   persona no acepta.
6. **Guardar** en una transacción: todo entra como **borrador importado** de la base, con `id_origen` por ficha (volver
   a importar el mismo archivo no duplica: actualiza los borradores que nadie tocó).
7. **Revisión y publicación:** cocina repasa ficha por ficha (corrige lo marcado, confirma alérgenos, sube la foto) y
   gerencia publica. «Publicar todas las revisadas» de un toque.

Primero en **staging** con el archivo real, cargado por la sesión del dueño; a **prod** con su firma (es carga de datos).

### 8.3 Fichas técnicas 2027 (cocina y barra) y recetario de cócteles

- Mismo importador con un **lector por formato** (la pantalla detecta cuál es o lo pregunta).
- De las fichas técnicas se toman cantidades, sub-recetas, rinde, procedimiento, alérgenos y foto. **Los costos de la
  planilla no se importan** (están fuera del área de impresión por algo: en la app el costo sale de las facturas). Si
  una ficha técnica y el recetario actual traen el mismo plato, la pantalla muestra el diff y la persona elige.
- Cócteles: una pestaña por sección de la carta → categoría; «activo» → `inv_receta_local.activa`; unidades de barra.
- Mientras la app no tenga el editor de la Fase 1, la planilla sigue siendo donde trabaja el personal y se reimporta
  (por eso el paso 6 no pisa lo ya editado en la app).

## 9. PDF

- **Sin dependencia nueva:** vista de impresión + `window.print()` («Guardar como PDF»), como los reportes y los SOP.
- Tres alcances: **una receta**, **una categoría**, **el recetario completo** (con índice). Una ficha por hoja, tamaño
  carta, foto arriba, alérgenos y PCC destacados; en blanco y negro se lee igual.
- Pie de cada hoja: nombre, versión, vigencia, local, fecha de impresión y «Copia impresa: la vigente está en la app».
- Imprime lo guardado en el dispositivo (anda sin red). Para barra, opción **horizontal tipo carta por sección** (el
  «machete» que pidió el dueño), en la Fase 3.
- Quién imprime qué: D6. Gerencia tiene además «con costos» (Fase 2), que el personal no ve ni puede pedir.

## 10. Esquema, migraciones y numeración

### 10.1 Migraciones

| Mig | Fase | Qué trae | Toca plata | Depende de |
|---|---|---|---|---|
| **A** `recetario_base` | 0 | `inv_recetas`, `inv_receta_categorias`, `inv_receta_versiones`, `inv_receta_lineas`, `inv_receta_insumos`, `inv_receta_local` · RLS · disparador «publicada no cambia» · bucket `recetario-fotos` y sus políticas · `recetario_fichas`, `recetario_version_guardar`, `recetario_version_publicar`, `recetario_importar` | no | 091 (locales) |
| **B** `recetario_propuestas` | 1 | `inv_receta_permisos` · `recetario_proponer`, `recetario_resolver`, `recetario_permiso_guardar` · lectura del historial | no | A |
| **C** `recetario_costos_pos` | 2 | `inv_insumo_producto`, `inv_receta_pos` · `inv_receta_costos`, `inv_receta_margenes` | no escribe plata; **lee** costos | A, 208 y la de Líneas y costos v2 |

Todas **solo agregan** (ninguna reemplaza una función viva): no llevan guarda de md5, llevan guarda de «ya existe»,
`scripts/sql/NNN_rollback.sql` (borrar lo agregado) y batería con mutaciones. Esquema ⇒ **firma del dueño** en cada una.

### 10.2 Numeración (coordinación con la 210 de Líneas y costos v2)

- Hechos: ledger de prod = **209**; próximo libre = **210**. La spec de Líneas y costos v2 (PR #405) pide la 210 para su
  Fase 1, prevista para la semana que viene, y dice que el número se reserva **al abrir el PR de construcción**. Hoy la
  210 **no está** en `supabase/migraciones-reservadas.json`.
- Restricción dura: Branching rechaza una versión menor que la última aplicada en prod. **El número tiene que seguir el
  orden de entrada a prod**, no el orden en que se escribieron las specs.
- **Propuesta (D9):** numerar por orden de entrada. Con la decisión D2 (sin apuro), la de Líneas y costos entra primero y la tabla queda así:

| Orden previsto | Migración | Número |
|---|---|---|
| 1 | Líneas y costos v2, Fase 1 (entra primero, D2) | la próxima libre (hoy 210) |
| 2 | Recetario A (Fase 0) | la siguiente (hoy 211) |
| 3 | Recetario B (Fase 1) | la siguiente |
| 4 | Recetario C (Fase 2; va después de la de Líneas y costos v2) | la siguiente |

- Si el dueño prefiere no mover la 210 de Líneas y costos: Recetario A = 211 y **no se mergea hasta que la 210 esté en
  prod** (la Fase 0 pasa a la semana que viene).
- En los dos casos: cada número se registra en el JSON y en ESTADO **en el PR de construcción**, no en este PR de docs;
  y si otra migración se adelanta, se renumera antes del merge (regla 3 de numeración).

### 10.3 Multi-local

- Toda fila que depende del local lleva `location_id`; la base lo lleva en null **a propósito** y solo la publica el
  owner. Ninguna función asume un solo local: todas reciben `p_local` y validan `puede_ver_local`.
- Glosario de insumos y recetas: comunes. Variantes, activación, permisos, insumo → producto y código del PoS: por local.
- Una persona puede tener permisos en los dos locales (una fila por local).

## 11. Opciones

| | A · Recetario como documentos | **B · Módulo «Recetario» con modelo propio (recomendada)** | C · Ampliar las tablas viejas |
|---|---|---|---|
| Qué es | cargar cada ficha como un documento en el módulo de SOP (texto + PDF) | §2–§9: `inv_receta*`, versiones, variantes, vista de línea, costo como lectura | sumar columnas a `recipes` / `recipe_ingredients` / `ingredients` y abrirles permisos |
| Esta semana | sí, sin migración | sí, con una migración chica (firma) | sí, con migración |
| Buscar por ingrediente, escalar, paso a paso | no (es texto) | sí | sí |
| Editar con historial y aprobación | no | sí (Fase 1) | habría que construirlo igual |
| Multi-local y variantes | no | sí | no sin rehacer la llave (`product_name` único) |
| Costo vivo y PoS | no: hay que cargar todo de nuevo | sí, sin recargar (Fase 2) | atado al costo a mano y a `product_map`; choca con la 208 |
| Riesgo | bajo hoy; trabajo tirado después | medio: módulo nuevo | alto: mezcla permisos del personal con tablas que tienen costo, y arrastra un motor que nunca funcionó |
| Esfuerzo | 1 día | Fase 0: 4–5 días · Fase 1: 4–5 · Fase 2: 4–5 | parecido a B, con más deuda |

**Recomendación: B.** A sirve solo como puente si la firma de la migración se demora: en ese caso, lo más barato es
dejar el recetario actual donde está unos días más, no cargarlo dos veces.

## 12. Fases

| Fase | Qué entra | Migración | Lo ve el personal | Cuándo |
|---|---|---|---|---|
| **0 · Destrabar cocina** | modelo base · importador (recetario actual) · módulo «Recetario»: lista, buscador, categorías, ficha, paso a paso, escalar, imprimir una receta, lectura sin red · gerencia edita y publica (versión nueva con nota) · historial de solo lectura · cuentas (D3) · guía SOP nueva | **A** (firma) + carga de datos a prod (firma) | sí → validación física del dueño en la tablet de cocina | cuando termine Líneas y costos (D2) |
| **1 · Que el personal edite** | permisos por persona · proponer, revisar, aprobar o rechazar · diff · variantes por local y aviso de cambio en la base · vigencia con fecha · fotos subidas por el personal · PDF por categoría y completo | **B** (firma) | sí | semana siguiente |
| **2 · Costo y PoS** | insumo → producto por local · costo vivo por ficha · enlace con el código del PoS, margen y aviso · teórico contra venta · la pestaña «Recetas» de Inventario abre el Recetario | **C** (firma) | no (solo gerencia) | cuando el catálogo de productos tenga con qué ligar (después de Líneas y costos v2) |
| **3 · Barra y salón** | recetario de cócteles y fichas técnicas 2027 · impresión tipo carta para barra · ficha de salón con alérgenos (D8) | sin esquema nuevo (carga de datos, firma) | sí | después de la 1; barra puede adelantarse si su planilla está lista |

**Fase 0, lo mínimo que no se negocia:** leer rápido, PCC y alérgenos visibles, sin red, y que ningún costo llegue al
dispositivo del personal. Todo lo demás de la tabla puede recortarse antes que eso.

**Fuera de alcance:** descontar stock por venta (motor de F5) · pedido sugerido · etiquetas de producción y vencimiento ·
videos · traducción de fichas · avisos por correo o push · carta digital para clientes.

## 13. Criterios de aceptación y plan de pruebas

### 13.1 Criterios

| # | Criterio | Meta | Cómo se mide |
|---|---|---|---|
| R1 | Abrir una ficha desde la lista en la tablet de cocina | menos de 1 s con y sin red | recorrido en staging, modo avión |
| R2 | Buscar por un ingrediente devuelve todas las recetas que lo usan, también vía sub-receta | 100 % en el juego ficticio | prueba unitaria |
| R3 | Fichas del archivo que entran como borrador sin perder ingredientes, pasos ni PCC | 100 %; lo dudoso, marcado | informe de importación contra el conteo del archivo (§1.3) |
| R4 | Reimportar el mismo archivo | 0 duplicados; no pisa lo editado en la app | batería SQL |
| R5 | El personal no recibe ningún dato de costo ni precio | 0 campos, en la respuesta del servidor (no en pantalla) | JWT real de `cocina` y `barman`; inspección de la respuesta |
| R6 | `cocina` no ve barra; `barman` no ve cocina; nadie ve otro local; `anon`, `proveedor`, `cajero` y `salonero`, nada | vacío o 42501 | JWT real por rol, `begin read only` |
| R7 | Una versión publicada no se puede cambiar ni borrar | error en todo intento | batería SQL + mutación (quitar el disparador → cae) |
| R8 | Quien propone no puede aprobar lo suyo (salvo owner y manager) | 42501 | batería SQL + mutación |
| R9 | Escalar ×2 y volver a ×1 deja los mismos números; `escala = false` no cambia; tiempos no cambian | exacto | prueba unitaria con tabla |
| R10 | El diff marca cada cambio de un juego ficticio (cantidad, alta, baja, paso, alérgeno, foto) | 100 % | prueba unitaria |
| R11 | Alérgeno derivado de un insumo que la versión no declara | no se puede publicar sin resolver | batería SQL + render |
| R12 | Sub-receta en ciclo o a más de 4 niveles | rechazada al guardar | batería SQL |
| R13 | Costo de una ficha con una línea sin ligar | «incompleto», nunca total como si fuera completo ni cero | prueba de `inv_receta_costos` + mutación |
| R14 | Cambia el costo de un producto → cambia el costo de la ficha sin tocar la receta | en la siguiente lectura | batería SQL con dos compras ficticias |
| R15 | Foto: sin sesión o con rol sin permiso | no se puede leer ni listar | prueba de Storage con JWT real |
| R16 | Cerrar sesión borra las fichas y fotos guardadas en el dispositivo | 0 entradas | prueba de la caché |
| R17 | Imprimir una ficha escalada | la hoja dice el factor y los tiempos originales | prueba de render |
| R18 | Validación del dueño en la línea: encontrar una receta y seguirla paso a paso con la tablet a un brazo de distancia | sin acercarse ni hacer zoom | validación física |

### 13.2 Plan de pruebas

- **Unitarias (vitest):** lector de planilla con un libro **ficticio** (hoja normal, sin PCC, unidad vacía, cantidad de
  texto, alérgeno fuera de lista, tiempo raro) · normalizadores · escalado y redondeo · conversión de unidades (tabla,
  incluidos los pares sin fila) · diff · búsqueda sin acentos · resolución base o variante.
- **Render:** lista, ficha en dos columnas y en una, paso a paso, franja «Escalada», aviso «Hay una versión nueva»,
  «Alérgenos: por confirmar», editor (no deja enviar sin nota), vista de impresión, y que el botón de costos no exista
  para el personal.
- **SQL (con ROLLBACK):** permisos por rol, área y local · inmutabilidad · un solo borrador abierto · vigencia futura ·
  base o variante · ciclos · importación idempotente · mutaciones con `mutar_bateria.py`: quitar el filtro de área,
  quitar el de local, permitir editar una publicada, dejar aprobar al autor, tratar una línea sin ligar como cero.
- **Fechas:** «vigente desde» en hora de Costa Rica con el reloj fijo a las 23:30 CR (cambio de día en UTC).
- **Staging:** recorrido por rol con `satori-verificar` (tablet horizontal y teléfono), modo avión incluido; importación
  del archivo real cargado por la sesión del dueño.
- **Prod, solo lectura:** repetir §1.2 antes y después de cada pase.
- **Validación física del dueño:** Fase 0 y Fase 1 (las ve el personal).
- **No se prueba acá:** impresión en cada impresora del local · «wake lock» en cada tablet (se verifica en la que haya en
  la línea) · el formato exacto de las fichas técnicas 2027 y del recetario de cócteles (esta spec no los abrió).

## 14. Decisiones para el dueño

| # | Decisión | Opciones | Recomendación | ¿Firma? |
|---|---|---|---|---|
| D1 | Rumbo | A documentos · B módulo «Recetario» con modelo propio · C ampliar lo viejo | **B** | sí (dirección) |
| D2 | Fase 0 esta semana, con una migración chica | sí · esperar y hacerla junto con la Fase 1 | **sí** | sí (esquema) + validación física |
| D3 | Cómo entra la cocina (hoy no hay ninguna cuenta de cocina) | cuenta de estación por tablet, solo lectura, + cuentas personales para quien propone o aprueba · solo cuentas personales · solo cuenta de estación | **estación + personales** | sí (crea cuentas) |
| D4 | Quién publica | la base, solo el owner; la variante de un local, su jefe de área o su manager · todo el owner · cualquier manager también la base | **base el owner; variante el local** | sí |
| D5 | El recetario actual entra como | **base** de la marca, activo en el local de origen; el otro local activa o varía receta por receta · variante solo de ese local, sin base | **base** | sí |
| D6 | Quién imprime | el personal, una receta; categoría y completo, solo quien aprueba y gerencia · todos, todo · solo gerencia | **una receta el personal** (las recetas son secreto del negocio) | no (va con D2) |
| D7 | Alérgenos de lo importado | «por confirmar» hasta que alguien con nivel «aprueba» los revise · publicar como vienen | **por confirmar** | sí (seguridad alimentaria) |
| D8 | Ficha de salón (foto, descripción y alérgenos para saloneros) | sí, en la Fase 3 · no | **sí** | no (se confirma al llegar) |
| D9 | Numeración | por orden de entrada: Recetario A = 210, Líneas y costos v2 = 211 · Líneas y costos queda 210 y el Recetario espera con la 211 | **por orden de entrada** | sí |
| D10 | Preparaciones de la casa sin ficha | importarlas como sub-recetas «por completar» y que cocina las llene · importarlas como insumo simple | **sub-recetas por completar** | no |
| D11 | Carga de las fichas a prod | tras revisar en staging, con firma · directo a prod | **staging primero** | sí (datos en prod) |

## 15. Riesgos

| Riesgo | Mitigación |
|---|---|
| Un alérgeno mal importado llega a la línea | D7: «por confirmar» hasta revisión; aviso de alérgeno derivado (§2.6) |
| La tablet muestra una versión vieja | versión y fecha en el pie; aviso al reconectar; nunca cambia sola en medio de una preparación |
| El recetario sale del local (foto de pantalla, PDF) | no se evita del todo; se acota: permisos por área y local, impresión limitada (D6), caché borrada al cerrar sesión, pie con quién imprimió |
| Dos catálogos de «ingredientes» (glosario y productos) se desordenan | el glosario solo nombra; el stock y el costo viven en `inv_productos`; un insumo se liga a un solo producto por local |
| La cuenta de estación la usa cualquiera | solo lee; no propone ni aprueba; no ve costos |
| La Fase 0 se cruza con Líneas y costos v2 | no comparten tablas hasta la Fase 2; numeración por orden de entrada (D9) |
| La planilla y la app divergen mientras conviven | importación idempotente que no pisa lo editado; una sola fuente por receta desde que se publica en la app |

## Decisiones del dueño (30-nov-2026)

- D1 · Módulo propio `/recetario` (opción B) · firmada por chat
- D2 · Sin apuro: no hay Fase 0 esta semana; arranca cuando termine Líneas y costos · firmada por chat
- D3 · Cuenta de estación por local, solo lectura, más cuentas personales para quien propone o aprueba · firmada por chat
- D4 · La base la publica el owner; la variante del local, el jefe o manager de ese local · firmada por chat
- D5 · El recetario de muestra entra como base de la marca; cada local activa o varía receta por receta · firmada por chat
- D6 · Una receta el personal; categoría y completo, solo quien aprueba y gerencia (recomendación de la spec) · firmada por chat
- D7 · Alérgenos importados «por confirmar» hasta revisión de un jefe · firmada por chat
- D8 · Ficha de salón en la Fase 3 (recomendación de la spec) · firmada por chat
- D9 · Numeración por orden de entrada a prod (igual que #405): la primera que llegue toma 210, la siguiente 211 · firmada por chat
- D10 · Preparaciones de la casa sin ficha: sub-recetas «por completar» (recomendación de la spec) · firmada por chat
- D11 · Carga de las fichas a staging primero y a prod con firma · firmada por chat
