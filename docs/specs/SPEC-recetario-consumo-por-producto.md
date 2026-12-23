# SPEC — Recetario y consumo por producto

> **Clase:** SPEC de INVESTIGACIÓN / DECISIÓN. **No autoriza código, migraciones ni cambios en ninguna base**: cada fase se
> construye con la firma del dueño (§5 y §7). **Fecha:** 2026-12-19. **Base:** `main` `c9bf351`, ledger de prod 286.
> **Pedido del dueño (19-dic):** armar la spec del recetario, «efectivo y fácil en usabilidad para poder controlar bien el
> consumo por producto».
> **Decisiones del dueño (20-dic, por pop-up):** D-RC-1 a D-RC-6 y D-RC-8, la opción (a); D-RC-7, con texto propio
> (§2.10). Están en §7. Decidir no es firmar una migración: cada PR con 🖊️ sigue pidiendo su firma (§5). Quedan dos
> decisiones nuevas, D-RC-9 y D-RC-10 (decididas por el dueño el 20-dic, las dos en (a)).
> **Se apoya en** (y no contradice): la spec madre `SPEC-recetas-inventario-2026-12-10` (proyecto de Claude; D-RI-1 a
> D-RI-11 firmadas el 10-dic), [SPEC-recetario-interactivo](SPEC-recetario-interactivo.md) (D1–D11 del 30-nov),
> [SPEC-compras-stock-costos](../inventario/SPEC-compras-stock-costos.md) §7 y §8,
> [SPEC-inventario-v0](../inventario/SPEC-inventario-v0.md), las migraciones 198, 222, 229, 244 a 271 (conteo y
> recetario) y 280, y la guía [6.16](../sop-app/6.16%20Conteo%20de%20Barra%20y%20Cocina.md). Donde esta spec se aparta de
> algo firmado o lo precisa, está todo junto en §10.
> **Mediciones:** prod en SOLO LECTURA el 19-dic-2026 (`begin read only … rollback`): solo conteos, porcentajes y formas.
> **Ningún nombre real de persona, proveedor, plato o ingrediente del negocio ni monto real aparece acá. Todos los
> ejemplos y todos los colones son ficticios.**

## 0. En una página

**La idea, en tres frases.**

1. **La ficha la confirma quien la cocina**, en la tablet y en un minuto: ve la receta entera, toca solo lo que está
   distinto y manda «Así lo hacemos». El dueño publica de a muchas.
2. **Los dos vínculos que faltan** (lo que se vende → ficha; ingrediente → producto que se compra) **se hacen en lote**, con
   la sugerencia a la vista y con «Deshacer», empezando siempre por lo que más plata destraba.
3. **Después de cada conteo, una sola lista por producto:** cuánto se gastó, cuánto debió gastarse y la diferencia en
   colones. Siempre dice qué parte está cubierta, y de cada diferencia se llega a su causa en tres toques.

**Lo que encontramos en prod (19-dic).** El detalle está en §1.3.

| # | Hecho | Qué significa |
|---|---|---|
| 1 | 145 recetas cargadas: 101 con borrador, **0 publicadas**, 44 preparaciones sin escribir | Nada costea todavía |
| 2 | **104 de 568 líneas** de las fichas no entraron al borrador (dudas del importador), en 52 fichas | Publicar tal cual costearía de menos |
| 3 | **47 de 76 platos** llevan una preparación que no está escrita; 36 de las 44 sin escribir las llevan los platos más vendidos | Su costo queda incompleto hasta escribirla: es el trabajo más largo de los jefes |
| 4 | No hay ninguna pantalla para ver una receta; el borrador es de un solo autor; el jefe de Cocina no tiene usuario | Quien sabe la receta no tiene cómo tocarla |
| 5 | La encuesta «Recetas · lo que falta» nunca se prendió: 0 preguntas, 0 respuestas | Los jefes todavía no pudieron contestar nada |
| 6 | No existen los dos vínculos (lo que se vende → ficha; ingrediente → producto) | 0 % de la venta con costo confiable |
| 7 | 234 códigos del PoS vendidos en 30 días: **26 hacen el 50 % de la venta, 69 el 80 %, 131 el 95 %** | El trabajo humano es corto si se ordena por venta |
| 8 | La sugerencia por nombre alcanza al **81 % de la venta** (46 códigos con el mismo nombre que una ficha = 40 %) | Se puede ligar en lote |
| 9 | Las líneas en ₡0 son el 22 %, pero **el 99 % de esas unidades es el código que cuenta las personas de la mesa** | No gasta producto: son 5 códigos, vienen marcados y se resuelven en un toque |
| 10 | El primer conteo en la app (14-dic) no ancló: 0 de 17 lugares aprobados, 3 a medias | Con la regla de hoy, Cocina no tendría consumo; por producto, 87 de 144 sí |

**Qué hace cada persona y cuánto le lleva.**

| Persona | Dónde | Qué hace | Cuánto |
|---|---|---|---|
| Jefe de Cocina · jefe de Barra | Tablet del área (Satori Conteo); el que tiene usuario, también en su celular | Revisa cada ficha de su área una vez («Así lo hacemos»), escribe las preparaciones que faltan y contesta lo que gerencia le pregunta (con qué producto lo hacen, cuánto pesa). Después: mira sus 5 productos con diferencia | 1 minuto por ficha y unos 3 por cada preparación sin escribir: entre 2 y 3 horas, entre los dos, para lo que hace el 80 % de la venta. Después, 5 minutos por semana |
| Contador | Computadora | Liga lo que se vende y los ingredientes (una vez), carga cuánto se aprovecha de cada producto, mira costos y consumo cada lunes | 2 a 3 horas la primera vez; 20 minutos por semana |
| Dueño | Celular | Publica en lote lo que revisaron los jefes; mira la salud de las recetas, los avisos de costo y el consumo | 10 minutos por semana |
| Manager (su local) | Celular o computadora | Lo mismo que el contador en su local, menos fijar cuánto se aprovecha y publicar la base | A demanda |

**Un lunes cualquiera, cuando esté todo.**

1. A la apertura, Barra y Cocina cuentan en la tablet, como hoy.
2. El manager aprueba cada lugar. Al aprobarlo, sus productos aparecen en «Consumo».
3. El contador abre «Consumo»: ve los productos con más diferencia en colones y cuánto cubre el número. Abre los tres
   primeros (conteos, compras, lo vendido) y anota qué pasó.
4. El jefe ve en la tablet sus 5 productos, en cantidades, y contesta lo que sabe. El jefe de Cocina anota qué comió el
   personal en el turno (3 toques).
5. El dueño ve en el Inicio «Consumo de la semana · 5 productos para mirar» y «3 platos subieron de costo». Entra solo
   si quiere el detalle.

**Cuatro palabras, siempre las mismas en pantalla.**

| En pantalla | Qué es | En la base |
|---|---|---|
| **Lo que se vende** | Un código del PoS: lo que se cobra en la cuenta | `pos_productos (local, codigo)` |
| **Ficha** | La receta: un plato, una preparación de la casa o algo que «se vende tal cual» | `inv_recetas` y sus versiones |
| **Ingrediente** | Lo que la ficha dice que lleva, con el nombre que usa la cocina | `inv_receta_insumos` (el glosario) |
| **Producto** | Lo que se compra y se cuenta | `inv_productos` (el artículo) |

**Cortesías y comida del personal (D-RC-7, decidida el 20-dic).** Son un costo aparte. Se calculan con la receta, **no
entran en la diferencia ni en el food cost de Barra o de Cocina**, y tienen renglones propios para el P&L: comida del
personal → costo de empleado; cortesías → costo de cortesías, separado en comida y bebida. El detalle está en §2.10.

**Sin esperar ningún PR** (son toques del dueño o del manager, no código): en «📝 Recetas · lo que falta», tocar
«Actualizar preguntas y prioridad» y prender la encuesta (ya está en prod; lo que respondan los jefes se va a ver cargado
en la ficha de §2.1); y revisar y aprobar los lugares completos del conteo del 14-dic y del 21-dic (aprobar no vence):
con eso hay consumo real desde la primera semana. Y desde hoy, **cada cortesía se marca en el PoS con el plato o el
trago real en ₡0**, no con el código genérico: así ya dice qué se regaló (§2.10).

## 1. Base de profundidad

### 1.1 Objetivo y métrica semanal

**Objetivo:** que cada lunes el dueño sepa, sin planilla, **en qué producto se le fue la plata y por qué**; y que el
camino hasta ahí lo sostengan cuatro personas con pocos toques por semana.

**Métrica (la de la spec madre, sin cambios):**

> **% de la venta neta de los últimos 30 días con costo confiable.** Una venta tiene costo confiable si su código del PoS
> está ligado a una ficha publicada y todas las líneas que costean tienen un producto ligado con costo por unidad base.
> Metas firmadas: ≥ 80 % a las 4 semanas de abrir «Salud de recetas» y ≥ 95 % a las 10. Línea de base hoy: **0 %**.

Para saber cada semana **dónde está trabada**, se mide como un embudo de cuatro escalones (cada pantalla de §2 mueve uno):

| Escalón | Qué mide | Hoy | Quién lo mueve |
|---|---|---|---|
| E1 · con decisión | % de la venta cuyo código ya tiene decisión (ficha, «se vende tal cual» o «no gasta producto») | 0 % | Contador, dueño |
| E2 · con ficha publicada | % de la venta ligada a una ficha **publicada** | 0 % | Jefes (revisan) y dueño (publica) |
| E3 · con costo confiable | E2 y además todos sus ingredientes con producto y costo: **la métrica** | 0 % | Contador |
| E4 · consumo cubierto | % de los productos contados con consumo real, y % de la venta que explica el teórico | 0 % | Quien cuenta y quien aprueba |

Un código marcado «no gasta producto» cuenta como resuelto (su costo es cero por decisión); hoy esos códigos pesan menos
del 1 % de la venta. La métrica de stock de la spec madre (varianza no explicada sobre consumo teórico, por área) sigue
igual: su meta se fija con 4 semanas de dato (D-RI-8). El SQL de cada métrica entra a
[BASE-PROFUNDIDAD.md](../BASE-PROFUNDIDAD.md) en el PR que crea sus tablas (hoy no existen).

### 1.2 Causa raíz, con datos de prod

Siete causas encadenadas. Las tres primeras son nuevas respecto de la spec madre: aparecieron al importar.

1. **Las fichas están en la base, pero nadie las puede ver ni corregir.** No existe ninguna pantalla de recetas (solo
   «Importar fichas» y la lista de respuestas de la encuesta). El borrador es de quien lo creó (un borrador por autor, y
   la base de la marca la escribe solo el owner), así que los 101 borradores son de una sola persona. El jefe de Cocina no
   tiene usuario: entra solo por la tablet. **Quien sabe la receta no tiene cómo tocarla.**
2. **Lo importado está incompleto de una manera que no se ve.** El importador deja afuera del borrador toda línea
   dudosa (queda guardada en la ficha de origen): 104 líneas en 52 fichas. Además hay 44 preparaciones sin escribir de las
   que dependen 47 platos, 3 preparaciones sin rinde y alérgenos «por confirmar» en las 101. El borrador se ve prolijo, y
   a la mitad de las fichas les faltan ingredientes.
3. **El camino para completar tiene un paso fuera de la app.** La encuesta junta respuestas que «no aplican nada»:
   pasarlas a la ficha lo hace el coordinador a mano y con firma. Son 218 dudas. Y hoy ni siquiera está prendida.
4. **Faltan los dos vínculos.** No existen las tablas: ni «este código del PoS es esta ficha» ni «este ingrediente es
   este producto».
5. **El costo existe por producto, pero nada lo junta con la ficha.** 292 de 379 productos de receta ya tienen costo
   por gramo, mililitro o unidad; no hay función que lo multiplique por la receta.
6. **El consumo real necesita dos conteos anclados y el primero no ancló.** Regla de hoy: un área ancla si **todos**
   sus lugares están completos y aprobados. El 14-dic hubo 3 lugares a medias en Cocina y ninguna aprobación.
7. **Las unidades no calzan solas.** De los 100 ingredientes con un producto parecido, 25 se miden distinto en la ficha
   que en la compra (gramos contra mililitros, unidades contra gramos). Sin ese dato la línea no costea. Pedirlo en una
   ficha larga del producto es donde los sistemas del mercado pierden a la gente.

**Otros caminos con el mismo problema.**

- **La encuesta de ubicación** (mig 269) tiene el patrón de la causa 3: las respuestas no cambian nada y las pasa el
  coordinador. Hay 24 propuestas pendientes. Esta spec no la arregla; deja la lección, que vale para las dos: **lo que
  una persona con autoridad responde en pantalla tiene que quedar como propuesta que otra persona aprueba en
  pantalla**, no como insumo de un script.
- **«Esperado: —»** en «Ver conteos» y el **«Food Cost» en pausa** esperan lo mismo que esta spec. «Esperado» lo llena
  el PR 10. Al «Food Cost» le quedan listas sus piezas (costo por plato, debió gastarse y se gastó); su informe por
  período sale después (§6).
- **Cortesías y comida del personal.** Las cortesías se marcan con 3 códigos que no dicen qué se regaló (107 líneas en 6
  meses) y la comida del personal no se marca (0 líneas). Hoy ese consumo no deja rastro y se le cargaría al área como
  diferencia sin explicar. El dueño decidió (D-RC-7) que son un costo aparte, con receta y con renglón propio en el
  P&L: el diseño está en §2.10.

### 1.3 El dato crudo (prod, 19-dic, solo lectura)

**Recetario**

| Medida | Valor |
|---|---|
| Recetas · platos · preparaciones · «se vende tal cual» | 145 · 76 · 69 · 0 |
| Por área (platos + preparaciones) | Cocina 12 + 45 · Sushi 40 + 0 · Barra 24 + 24 |
| Versiones · estado · ámbito · autores | 101 · todas borrador · todas base de la marca · 1 |
| Recetas sin ninguna versión | 44, todas preparaciones sin ficha (43 las usa alguna línea) |
| Líneas del borrador · de ingrediente · de sub-receta | 464 · 333 · 131 |
| Líneas por ficha (mediana · máximo) · fichas sin líneas | 4 · 12 · 2 |
| Unidades de las líneas | g 342 · ml 83 · ud 32 · oz 5 · dash 1 · porción 1 |
| Glosario de ingredientes (g · ml · ud) | 136 (84 · 33 · 19); 76 se usan en una sola línea; 15 en cinco o más |
| Líneas en la ficha de origen · que entraron · **que no entraron** | 568 · 464 · **104** (en 52 fichas) |
| Fichas marcadas «incompleta» en su origen · con dudas del importador (mediana · máximo por ficha) | 101 de 101 · 94 (2 · 9) |
| Dudas por tipo (fichas) | sub-receta sin ficha 91 (47) · ingrediente fuera del glosario 61 (41) · unidad desconocida 24 (17) · lleva otro plato 18 (6) · unidad de otra familia 11 (10) · cantidad inválida 7 (5) · rinde dudoso 4 (4) · sin ingredientes 2 (2) |
| Con rinde | 97 de 101 (platos: 75 de 76 en «1 porción»; preparaciones: 22 de 25) |
| Platos que llevan alguna preparación · **que dependen de una sin escribir** · profundidad máxima | 66 de 76 · **47** · 2 |
| Alérgenos por confirmar · sin foto · sin pasos | 101 · 101 · 1 |
| Recetas activas en algún local (`inv_receta_local`) | 0 |
| Encuesta de recetas: preguntas · respuestas · prendida | 0 · 0 · no |
| Jefes marcados | 1 de Barra (con usuario) · 1 de Cocina (sin usuario) |
| Tablas de vínculos (`inv_receta_pos`, `inv_insumo_producto`) · funciones de costo o de consumo teórico | no existen · ninguna |

**Lo que se vende** (30 días completos, del 19-nov al 18-dic; un local)

| Medida | Valor |
|---|---|
| Códigos vendidos · con venta · solo en ₡0 · líneas sin código | 234 · 228 · 6 · 0 |
| Cuántos hacen el 50 % · 80 % · 90 % · 95 % · 99 % de la venta | 26 · 69 · 100 · 131 · 185 |
| Parte de la venta de los primeros 10 · 20 · 50 · 100 | 28 % · 43 % · 70 % · 90 % |
| Rubro | comida cerca de ¾ de la venta, bebida cerca de ¼ (116 códigos de bebida, 104 de comida) |
| Líneas en ₡0 · unidades en ₡0 | 22 % · 24 % |
| De esas unidades en ₡0: el código que cuenta personas · cortesía · comida | 99 % · 1 % · menos de 1 % |
| Cortesías en 6 meses | 107 líneas, todas en ₡0, en 3 códigos que nunca se venden con precio |
| Líneas de «personal» en 6 meses | 0 |
| Cantidades no enteras o negativas | 0 |
| Códigos que cambiaron de nombre en un año | 3 de 421 |
| Facturas entre las 0 y las 6 h (90 días) | 0,1 % |

**Qué puede sugerir la app** (similitud por palabras, la de `sugerencias.ts`, repetida en SQL para medir)

| Medida | Valor |
|---|---|
| Códigos con una ficha de nombre parecido · muy parecido · igual | 110 (72 % de la venta) · 55 (47 %) · 46 (40 %) |
| De los 69 códigos del 80 %: con ficha parecida · sin | 47 · 22 |
| Fichas que reciben más de un código (máximo) | 21 (7) |
| **Fichas detrás de los 69 códigos del 80 %:** platos · con sus preparaciones · de esas, sin escribir | 42 (66 % de la venta) · 86 · **36** |
| Códigos sin ficha parecida | 118 (28 % de la venta): 79 de bebida (14 %) y 32 de comida (13 %) |
| De esos, con un producto comprado de nombre parecido | 63 (13 %); 53 son bebidas (9 %), casi todas por botella: candidatos a «se vende tal cual» |
| Sin ficha ni producto parecido | 55 (15 %): 23 de comida (10 %) y 26 de bebida (5 %): **platos y tragos que se venden y no tienen ficha** |
| Venta alcanzada por alguna sugerencia | 81 % |
| Ingredientes con un producto parecido · muy parecido · igual | 100 de 136 (82 % de las líneas) · 49 · 39 |
| De esos 100: misma unidad base · otra (hace falta conversión) | 74 · 25 |
| Ingredientes con varios productos candidatos (máximo) · sin ninguno | 37 (9) · 36 |
| Fichas con algún ingrediente sin producto | 96 de las 96 que tienen líneas de ingrediente (el vínculo no existe) |
| Fichas que quedarían con todos sus ingredientes ligados solo con las sugerencias · y además con costo · y sin pedir ninguna conversión | 51 · 39 · 25 |

**Compras y conteo**

| Medida | Valor |
|---|---|
| Productos activos · de receta · con contenido por unidad · con costo por unidad base | 447 · 379 · 368 · 292 |
| Movimientos del ledger | solo compras y notas de crédito (ninguna merma ni traspaso todavía) |
| Áreas que cuentan · lugares · productos con lugar | Barra y Cocina · 4 y 13 · 117 y 144 |
| Productos en más de un lugar · en las dos áreas a la vez | 113 (97 de Barra y 16 de Cocina) · ninguno |
| Parte del monto comprado en 90 días que está en productos con lugar | 75 % |
| Conteo del 14-dic | Barra 4 de 4 completos · Cocina 10 completos y 3 a medias · **0 aprobados** |
| Si se aprueban los lugares completos: productos con total, con la regla de hoy (toda el área) · por producto (todos sus lugares) | Barra 117 de 117 · 117 de 117 — Cocina **0 de 144** · **87 de 144** |

### 1.4 Qué haría el mejor del mundo (lo que nadie está pidiendo)

1. **Confirmar la receta donde se cocina.** La ficha entera en una pantalla, con el hueco marcado en el renglón donde
   va, y un solo botón grande. No un formulario.
2. **Ordenar todo por plata y mostrar el porcentaje moverse.** Cada lista arranca por lo que más venta destraba y cada toque
   mueve un porcentaje que está arriba.
3. **Sugerir con evidencia.** La sugerencia dice por qué («mismo nombre», «se compró 9 veces») y solo lo seguro viene
   marcado. Nada se liga solo.
4. **Preguntar la conversión en idioma de cocina y en el lugar:** «¿Cuánto pesa 1 litro?», «¿Cuánto pesa 1 unidad?». Si
   quien liga no lo sabe, la pregunta le llega al jefe, que tiene la balanza.
5. **Distinguir «corregí un error» de «la receta cambió».** Un error se corrige también para lo ya vendido; un cambio
   rige desde su fecha. La documentación que miramos de Toast, Square y MarketMan no lo describe; sin eso, la primera
   diferencia sale torcida.
6. **Decir siempre cuánto cubre el número.** Un total de consumo sin cobertura engaña: con el 70 % de las recetas, la
   diferencia es en parte «lo que todavía no sé». La pantalla dice «al menos» y «hasta» cuando corresponde.
7. **No acusar por debajo de lo que el conteo puede medir.** Una botella abierta se cuenta en cuartos: dos conteos en
   dos lugares pueden errar media botella. Lo que cae adentro de ese margen se muestra gris.
8. **Abrir la diferencia hasta su causa en tres toques:** conteos, compras, lo vendido que lo usa y lo que falta ligar; y
   dejar anotado qué pasó, para que la semana siguiente no se vuelva a investigar lo mismo.
9. **Que la varianza no sea un juicio a una persona:** por producto, primero el contador, y al jefe en cantidades.
10. **Que el consumo real salga antes que las recetas.** «Cuánto se gastó de cada producto esta semana y cuánta plata
    es» no necesita ninguna ficha: sale con el segundo conteo.

### 1.5 Métodos y herramientas

- **Pareto** de la venta por código (medido) para ordenar todo el trabajo.
- **Similitud por palabras** (coeficiente de Dice de `sugerencias.ts`, ya probado en compras) con dos umbrales medidos
  contra prod: 1 (mismo nombre: viene marcado) y 0,5 (se parece: un toque cada uno).
- **Lista de materiales con sub-recetas** (explosión recursiva con guarda de ciclos y tope de 4 niveles): ya existe como
  lógica pura (`src/modules/recetario/logica/`) con sus pruebas.
- **Costo promedio ponderado** de 90 días, sin IVA (`inv_costos`), y ponderado por cantidad cuando un ingrediente tiene
  varios productos.
- **Real contra teórico descompuesto** (lo vendido · cortesías · merma anotada · sin explicar) sobre **inventario
  periódico** entre dos conteos.
- **Propagación del error de medida** del conteo (medio paso por lectura) para el margen de cada producto.
- **Pruebas de propiedad:** el doble de ventas da el doble de teórico; el costo del plato es la suma de sus líneas; una
  sub-receta anidada da lo mismo que aplanada; deshacer un lote deja el estado exacto.
- **Medición con volumen de prod antes de cada firma** (P2): el volumen es chico para una base de datos (decenas de
  miles de líneas de venta por año); se prueba con el triple.

### 1.6 Quién juzga desde afuera

| Qué | Juez (no es quien construye ni el coordinador) |
|---|---|
| Fichas revisadas | Publica otra persona que la que revisó. Y el contador pesa en la cocina 10 fichas al azar y las compara con lo publicado |
| Vínculos de lo que se vende | Verificador independiente con una muestra de 30 códigos al azar de los 131 del 95 %, contra la carta |
| Conversión y rendimiento | El eco en pantalla («20 g son 19 ml») y el contador sobre los 12 ingredientes que más plata mueven |
| Costo por plato | 10 fichas costeadas a mano por el contador, diferencia ≤ 1 % (spec madre) |
| Consumo real | Un producto recalculado a mano con sus conteos y sus facturas; la consulta suelta del coordinador como segundo cálculo |
| Consumo teórico | Un día real recalculado por un verificador independiente (spec madre) |
| Pantallas | Un agente que las recorre por rol en staging; validación física del dueño solo de lo que ve el personal (la tablet del jefe) |
| Esquema y permisos | Verificador independiente, batería con mutaciones y respuesta del servidor inspeccionada con el JWT de cada rol |

### 1.7 Qué más toca

Guías `docs/sop-app/` (6.16 y la fila de Inventario del [INVENTARIO](../sop-app/INVENTARIO.md); el Recetario va a necesitar
la suya) · `pantallasPausa.ts` (las pestañas viejas «Recetas», «Consumo» y «Food Cost» se retiran al final, §5) · el
Inicio («Para hacer hoy») · «Ver conteos» (suma la vista «Consumo») · «Pendientes del jefe» de Satori Conteo (#585) ·
«Importar fichas» (sigue igual; ver §4 caso 19) · Ventas v2 (se lee `pos_ventas_productos`; no se toca).
**PRs abiertos que se cruzan** (ninguno bloquea): el #585, que es la entrada del jefe en la tablet, y el #588, que cambia
cómo se muestra la unidad al contar.
**No toca:** Caja, `cash_movements` (I5), los sagrados, la ingesta de facturas, la Bandeja ni el ledger de stock
(`inv_movimientos` solo se lee).

## 2. Recorridos por persona: pantallas, toques y textos

Los números de las pantallas son de ejemplo (ficticios), salvo donde dice «medido». Los textos entre «comillas» son los
finales. Todo en voseo y con palabras de cocina: «lleva», «rinde», «se aprovecha», «se vende tal cual».

### 2.0 Dónde vive cada cosa

| Pantalla | Dónde | Quién | Aparato |
|---|---|---|---|
| **Recetas por revisar** | Satori Conteo → «Pendientes del jefe» (#585, hoy en borrador: si todavía no salió, la entrada es la que ya abre la encuesta de recetas en la tablet). Un jefe con usuario la tiene también en Recetario | Jefe del área | Tablet, celular |
| **Recetario → Fichas** («Para publicar») | Módulo nuevo «Recetario» de la app completa (D1 del 30-nov) | Dueño y contador; el manager lee | Celular, computadora |
| **Recetario → Salud** | Mismo módulo | Dueño, contador, manager de su local | Computadora, celular |
| **Recetario → Costos** | Mismo módulo | Dueño, contador, manager de su local | Computadora, celular |
| **Consumo** | Inventario → «🗂 Ver conteos», al lado de «Conteos» y «Stock» | Dueño, contador, manager; el jefe ve su parte en la tablet (D-RC-6) | Los tres |
| **Cortesías y personal** (§2.10) | Para anotar: Satori Conteo → «Pendientes del jefe» y, para gerencia, dentro de «Consumo». Los colones: solo en «Consumo» | Anotan el jefe del área y gerencia; los colones los ve solo gerencia | Los tres |

No se suma ninguna pestaña a Inventario (pedido del dueño del 2-dic). «Recetario» es un módulo más de la grilla del
Inicio, con tres vistas para gerencia. Cuando se construya la vista de línea para el personal (fuera de esta spec), vive
en el mismo módulo.

**Qué cambia para el personal:** solo los jefes ven algo nuevo, y son entradas dentro de «Pendientes del jefe» (las
recetas por revisar y, más adelante, «Cortesías y comida del personal»). Quien
cuenta sigue contando igual. Nadie más ve nada distinto.

### 2.1 El jefe de Cocina o de Barra revisa una ficha y la propone

**Por qué una ficha por pantalla y no una pregunta por pantalla.** El jefe tiene que confirmar la receta entera igual
(7 fichas no tienen ninguna duda y también hay que mirarlas; a 52 les faltan líneas que el importador dejó afuera). Un
borrador tiene 4 líneas de mediana y 12 como máximo: entra en una pantalla. Ver el plato completo le recuerda lo que falta,
y cada hueco se arregla en el renglón donde va. La encuesta de una pregunta por pantalla (mig 280) queda como puente: se
puede prender ya, y lo que respondan aparece cargado en el hueco de la ficha para confirmarlo (D-RC-1).

**Lista** (tablet de la cocina, horizontal):

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ ‹ Pendientes del jefe         Recetas de Cocina                         Revisa: Ana P.   │
│ Revisaste 12 de 57 · lo que falta es el 41 % de lo que se vende   ▓▓▓▓▓░░░░░░░░░░░░░░░   │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Por revisar 45 ]   [ Enviadas 9 ]   [ Publicadas 3 ]                      🔍 Buscar    │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ ↩ Plato E         Te la devolvieron: «revisar la cantidad de salsa»                    › │
│   Plato A         se vende mucho · 4,2 %                        Faltan 2 datos         › │
│   Preparación P   la llevan 6 platos · 9,8 %                    Sin escribir           › │
│   Plato B         3,1 %                                         Para mirar             › │
│   Plato D         1,0 %                                         Faltan 5 datos         › │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

Orden: primero lo devuelto; después, por lo que se vende (una preparación hereda la venta de los platos que la llevan,
como ya calcula la 280). Estados: «Falta 1 dato» · «Faltan N datos» · «Para mirar» · «Sin escribir» · «Te la
devolvieron: «…»» · «Enviada» · «Publicada».

**Ficha** (tablet horizontal; en el celular, una sola columna: LLEVA, RINDE y el enlace «Ver cómo se hace»):

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ ‹ Recetas     Plato A · plato de Cocina                                   Faltan 2 datos │
│ ¿Así lo hacen hoy? Tocá lo que esté distinto.                                            │
├───────────────────────────────────────────────┬──────────────────────────────────────────┤
│ LLEVA                                         │ CÓMO SE HACE  (solo para leer)           │
│   Ingrediente uno                     120 g   │ 1. Primer paso de la ficha…              │
│   Ingrediente dos                      30 ml  │ 2. Segundo paso…                         │
│ ⚠ «salsa de la casa» · 40 g      ¿cuál es? ›  │ 3. Tercer paso…                          │
│ ⚠ Ingrediente cuatro              ¿cuánto? ›  │                                          │
│      en la ficha dice: «2 cdas colmadas»      │ CUIDADO                                  │
│   ↳ Preparación R                      10 g   │ • Mantener a menos de 5 °C               │
│   Ingrediente seis                  a gusto   │                                          │
│ [ + Agregar algo que falta ]                  │ Alérgenos: por confirmar                 │
├───────────────────────────────────────────────┤                                          │
│ RINDE    1 porción                            │                                          │
├───────────────────────────────────────────────┴──────────────────────────────────────────┤
│ [ No lo hacemos más ]                                     [ Así lo hacemos · Enviar  ✓ ] │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

Un renglón con ⚠ es una línea que el importador dejó afuera o una duda. Al tocarlo se abre, ahí mismo, una de dos hojas:

```
┌ Ingrediente cuatro · ¿cuánto lleva? ──────────┐   ┌ En la ficha dice: «salsa de la casa» ────────┐
│ En la ficha dice: «2 cdas colmadas»           │   │ ¿Cuál es?                                    │
│                 [  1 5  ]                     │   │ [ Preparación P ]  [ Ingrediente nueve ]     │
│ [ g ] [ kg ]          (solo su medida)        │   │ [ Ingrediente diez ]     (las más parecidas) │
│ ┌───┬───┬───┐                                 │   │ 🔍 Buscar otro…                              │
│ │ 1 │ 2 │ 3 │    [ A gusto ]                  │   │ [ Es una preparación nuestra sin escribir ]  │
│ │ 4 │ 5 │ 6 │    [ No lleva ]                 │   │ [ Es un ingrediente nuevo ]                  │
│ │ 7 │ 8 │ 9 │    [ No sé ]                    │   │ [ No lleva ]   [ No sé ]                     │
│ │ , │ 0 │ ⌫ │                 [ Listo ]       │   └──────────────────────────────────────────────┘
│ └───┴───┴───┘                                 │
└───────────────────────────────────────────────┘
```

- El teclado es el del conteo (1-2-3 arriba). La unidad viene elegida: la que más se usa para ese ingrediente en otras
  fichas. Solo se ofrecen unidades de la medida del ingrediente (peso, volumen o unidades), así no puede quedar una
  unidad que después no costee.
- Tocar un renglón **sin** ⚠ abre la misma hoja para cambiar la cantidad, «No lleva» o «Cambiar el ingrediente».
- Si el número queda muy lejos del que traía la ficha (más del triple o menos de un tercio), pregunta antes de aceptar:
  «En la ficha decía 120 g y pusiste 12 g. ¿Seguro?» → «Sí, son 12 g» · «Corregir».
- **Rinde:** en una preparación es obligatorio: «¿Cuánto sale de esta receta?» (número y g, kg, ml, litro o porciones).
- **«No sé» no traba:** el botón pasa a decir «Enviar con 1 duda para el dueño».
- **«No lo hacemos más»** propone sacar la ficha de uso. Lo decide el dueño; no borra nada.
- **Preparación sin escribir** (son 44). La pantalla pregunta primero «Esta preparación no está escrita. ¿Cómo es?»:
  «La hacemos acá: la escribo ahora» (ficha vacía con «+ Agregar») · «Se compra hecha» · «Está escrita en otro lado: se
  la paso al dueño» · «Ya no se usa».
- **Al enviar:** «Enviada al dueño. Sigue: Plato B.» y abre sola la siguiente de la lista.
- **Una ficha publicada se puede volver a abrir:** «Cambió algo» abre la misma pantalla y manda una revisión nueva.

**Reglas.**

- Ve las fichas de **su área** y de su local (las de sushi las revisa Cocina, como en la 280). Nunca ve costos, precios
  ni montos: solo «% de lo que se vende».
- **No cambia nada** hasta que gerencia publica: la revisión queda como propuesta, con su nombre, el aparato y la hora.
- Una sola revisión abierta por ficha: si otro jefe del área la abre, sigue la misma y ve quién la empezó.
- Quién revisa: los que tienen la casilla «Jefe de Barra» o «Jefe de Cocina» (no es un rol nuevo). Si hay uno solo,
  entra directo. Si elige su nombre alguien que no es jefe: «Solo el jefe de Cocina revisa las recetas».
- Sin señal: las fichas ya abiertas se leen y se corrigen; lo corregido queda en la tablet y «Enviar» dice «Sin señal:
  quedó guardado en esta tablet. Tocá «Enviar» cuando vuelva.»
- Nunca un error crudo: si la base rechaza algo, la pantalla lo dice en claro («Esa ficha ya la publicaron: mirá la
  nueva», «Este aparato ya no está habilitado: avisá al gerente»).

### 2.2 El dueño (o el contador) publica

Entrada: en el Inicio, el renglón «📋 Recetas para publicar · 9». En el celular:

```
┌ Recetario · Fichas ─────────────────────────┐
│ [ Para publicar 9 ]  [ Con el jefe 45 ]     │
│ [ Publicadas 3 ] [ Sin escribir 44 ] [Todas]│
├─────────────────────────────────────────────┤
│ ☑ Plato A               4,2 % de la venta   │
│   Ana P. · hoy 10:12 · 3 cambios          › │
│ ☑ Plato B               3,1 %               │
│   Ana P. · hoy 10:15 · igual a la ficha   › │
│ ☐ Trago T               2,0 %               │
│   Beto R. · ayer · 1 cambio · ⚠ 1 aviso   › │
├─────────────────────────────────────────────┤
│ [ Publicar las 8 marcadas ]                 │
│ La que tiene aviso se abre aparte.          │
└─────────────────────────────────────────────┘
```

Vienen marcadas las que no tienen aviso. Al tocar una fila se ve la ficha con lo que cambió (en la computadora, en tres
columnas):

```
┌ Plato A · Cocina · 4,2 % de la venta ───────────────────────────────────────────────────┐
│ Revisó Ana P. (jefa de Cocina) · hoy 10:12 · Tablet de cocina                           │
├───────────────────────────┬──────────────────────────┬──────────────────────────────────┤
│ Lleva                     │ En la ficha importada    │ Como lo hacen                    │
│ Ingrediente uno           │ 120 g                    │ 120 g                            │
│ Ingrediente dos           │ 30 ml                    │ 30 ml                            │
│ Preparación P             │ «salsa de la casa» ⚠     │ 40 g              ← la eligió    │
│ Ingrediente cuatro        │ «2 cdas colmadas» ⚠      │ 15 g              ← lo completó  │
│ Preparación R             │ 10 g                     │ no lleva          ← la sacó      │
│ Ingrediente seis          │ a gusto                  │ a gusto                          │
│ Rinde                     │ 1 porción                │ 1 porción                        │
├───────────────────────────┴──────────────────────────┴──────────────────────────────────┤
│ Avisos                                                                                  │
│ • Lleva «Preparación P», que todavía no está escrita: se puede publicar; su costo va a  │
│   decir «incompleto» hasta que se escriba.                                              │
│ Costo (solo gerencia): al menos ₡ 1 665 · incompleto: falta escribir «Preparación P»    │
├─────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Devolver a Ana P. ]       [ Corregir yo ]                               [ Publicar ]  │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

- **«Publicar»** deja la ficha como versión vigente. Después: «Publicada. **Deshacer**». En lote: «8 fichas publicadas.
  **Deshacer**». Deshacer retira esas versiones (no borra historia) y las fichas vuelven a «Para publicar». El
  «Deshacer» no se pierde al salir de la pantalla: queda en «Últimos lotes» durante 30 días.
- **«Devolver a …»** pide un motivo de un toque: «Revisar una cantidad» · «Falta un ingrediente» · «Sobra un
  ingrediente» · «Otra cosa…». Al jefe le aparece primera en su lista.
- **«Corregir yo»** abre la misma pantalla de §2.1.
- El renglón del costo aparece cuando exista el costo por plato (PR 9) y solo para quien puede verlo.
- **Avisos posibles:** preparación sin escribir · «Una cantidad cambió mucho: Ingrediente uno pasó de 120 g a 12 g» ·
  «Quedó 1 duda sin responder» · «Ingrediente nuevo: «…» (g). ¿No es «…»?» (para no duplicar el glosario) · «El jefe dice
  que ya no se hace» · «La ficha cambió en Drive después de esta revisión». «Alérgenos por confirmar» no es un aviso: es
  el estado normal hasta la vista de línea (D7 del 30-nov sigue igual).
- **Al volver a publicar una ficha que ya estaba publicada**, una sola pregunta: «¿Qué es este cambio?» → «Corrige un
  error (vale también para lo ya vendido)» · «La receta cambia desde [hoy ▾]».
- El resto de las vistas de «Fichas» son para mirar: «Con el jefe», «Publicadas», «Sin escribir» y «Todas» (las 145, con
  buscador y filtro Cocina · Sushi · Barra). Ahí se ve, por primera vez, qué se importó: cada ficha con sus líneas, las
  que no entraron marcadas, y de qué archivo vino.
- Cuando sale esta vista, el bloque «📝 Recetas · lo que falta» del dueño (mig 280) deja de hacer falta y se retira.

### 2.3 «Salud de recetas»: una lista de trabajo ordenada por la plata que destraba

```
┌ Recetario · Salud · Santa Teresa ───────────────────────────────────────────────────────┐
│ Venta de los últimos 30 días con costo confiable                                        │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░  46 %          meta 80 %                                 │
│ con decisión 81 %   ›   con ficha publicada 61 %   ›   con costo confiable 46 %         │
│                                                    [ Seguir con lo que más destraba › ] │
├─────────────────────────────────────────────────────────────────────────────────────────┤
│ Lo que se vende, sin decidir            43 códigos · 19 % de la venta         [ Abrir ] │
│ Ingredientes sin producto               36 · frenan el 18 % de la venta       [ Abrir ] │
│ Fichas que esperan al jefe              45 · 20 %                             [ Ver ]   │
│ Fichas para publicar                     9 · 11 %                             [ Abrir ] │
│ Datos que faltan para costear           12 · frenan el 6 %                    [ Abrir ] │
│ Cuánto se aprovecha, sin revisar        12 de los que más plata mueven        [ Abrir ] │
│ Platos que subieron de costo             4                                    [ Abrir ] │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

- Arriba, la métrica de §1.1 con sus escalones. El botón «Seguir con lo que más destraba» abre el grupo que más venta
  libera en ese momento: quien entra no tiene que elegir.
- Los grupos se ordenan solos por la venta que destraban. **Un grupo en cero no se dibuja.**
- «Frena el 18 %» = la parte de la venta cuyo costo está incompleto por algo de ese grupo. Mientras un código no está
  ligado, se usa la pareja por nombre solo para ordenar (como hace hoy la 280); la pantalla lo dice: «estimado».
- «Datos que faltan para costear»: un producto sin contenido por unidad (se completa ahí mismo: «¿Cuánto trae?»), un
  producto que nunca se compró (se le carga un costo de referencia o se espera la factura), una conversión que falta o
  una preparación sin rinde. Cada fila abre el dato que falta, no una ficha entera.

### 2.4 Ligar en lote lo que se vende, con sugerencias y deshacer

```
┌ Lo que se vende, sin decidir · 234 códigos vendidos en 30 días (medido) ───────────────┐
│ MISMO NOMBRE QUE UNA FICHA · 46 · 40 % de la venta (medido)       [ ☑ marcar todos ]   │
│ ☑ 1042  NOMBRE EN EL POS       212 vendidos · 3,1 %   → Plato A            [ Otra ▾ ]  │
│ ☑ 1077  OTRO NOMBRE            187 vendidos · 2,8 %   → Plato B            [ Otra ▾ ]  │
│ SE PARECE A UNA FICHA · 64 · 32 % (medido)                                             │
│ ☐ 2210  NOMBRE PARECIDO         96 vendidos · 1,4 %   → Trago T   [ Sí ]   [ Otra ▾ ]  │
│ PARECE QUE SE VENDE TAL CUAL · 53 · 9 % (medido)                                       │
│ ☐ 3051  BEBIDA EN BOTELLA      140 vendidos · 0,9 %   → 1 botella de «Producto X ·     │
│                                                          330 ml»  [ Sí ]   [ Otra ▾ ]  │
│ NO GASTA PRODUCTO · 5                                                                  │
│ ☑ 9001  PERSONAS               1 530 vendidos · ₡0    → no gasta producto              │
│ SE VENDE Y NO TIENE FICHA · 49 · 15 % (medido)                                         │
│ ☐ 1310  PLATO SIN FICHA         88 vendidos · 1,2 %   → [ Pedir la ficha a Cocina ▾ ]  │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Ligar los 51 marcados · 40 % de la venta ]                                           │
└────────────────────────────────────────────────────────────────────────────────────────┘
Después:  «51 ligados. La venta con decisión pasó de 0 % a 40 %.   Deshacer»
```

- **Solo «mismo nombre» y «no gasta producto» vienen marcados.** Lo que «se parece» pide un toque por fila («Sí»).
- **Tres decisiones posibles** por cada cosa que se vende (spec madre): **es esta ficha** · **se vende tal cual** (crea
  en ese toque una ficha de una línea, su ingrediente y el vínculo con el producto comprado: «1 botella», «150 ml de la
  botella» para una copa) · **no gasta producto** (personas, propina, envío, tarjeta de regalo, cortesía sin detalle).
- **«Otra ▾»:** «Buscar otra ficha…» · «Se vende tal cual…» · «No gasta producto» · «Son 2 porciones / media porción…» ·
  «Decidir después».
- **«Pedir la ficha a Cocina / Sushi / Barra»:** crea la ficha vacía con el nombre del PoS, la liga y le aparece al
  jefe en «Sin escribir» con su parte de la venta. Así lo que se vende y no tiene ficha deja de ser invisible.
- Varios códigos pueden ir a la misma ficha (pasa en 21 fichas: salón, llevar, tamaños).
- **Deshacer** devuelve exactamente lo que había, y queda en «Últimos lotes» durante 30 días. Si alguien cambió una
  fila después, esa fila no se toca y lo dice: «48 deshechos; 3 se cambiaron después y quedaron como están».
- La evidencia está en la fila: cuánto se vendió, qué parte de la venta es y por qué se sugiere.

### 2.5 Ligar ingrediente → producto, con cuánto se aprovecha y la conversión

```
┌ Ingredientes sin producto · 136 (medido) · por la venta que frenan ────────────────────┐
│ MISMO NOMBRE Y MISMA MEDIDA                                       [ ☑ marcar todos ]   │
│ ☑ Ingrediente uno (g) · 14 fichas · frena 6,1 %                                        │
│     → Producto U · por kilo · 9 compras en 90 días           Se aprovecha [ 100 % ]    │
│ SE PARECE                                                                              │
│ ☐ Ingrediente dos (ml) · 9 fichas · frena 3,0 %                                        │
│     → Producto Y · botella de 750 ml · 4 compras ¿es este?      [ Sí ]   [ Otro ▾ ]    │
│ HAY VARIOS PRODUCTOS · 37 (medido)                                                     │
│ ☐ Ingrediente tres (g) · 7 fichas · frena 5,2 %        ¿Con cuáles lo hacen?           │
│     ☑ Producto P1 · por kilo · 12 compras          Se aprovecha [ 76 % ]               │
│     ☑ Producto P2 · por kilo · 4 compras           Se aprovecha [ 70 % ]               │
│     ☐ Producto P3 · por kilo · 1 compra           [ Que lo diga el jefe ]   [ Listo ]  │
│ FALTA UN DATO PARA CONVERTIR · 25 (medido)                                             │
│ ☐ Ingrediente cinco (la ficha lo mide en gramos) → Producto Z (se compra por litro)    │
│     ¿Cuánto pesa 1 litro de «Producto Z»?   [ 1 030 ] g                                │
│     Así queda: 20 g de la ficha son 19 ml del producto.                                │
│                                              [ Listo ]   [ Que lo pese el jefe ]       │
│ SIN SUGERENCIA · 36 (medido)                                                           │
│ ☐ Ingrediente ocho (g)    [ Buscar producto… ]   [ Todavía no se compró ]              │
│                           [ No se compra: agua, hielo ]   [ Que lo diga el jefe ]      │
│                           [ En realidad es una preparación ]                           │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ [ Ligar los 31 marcados ]                                                              │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

**La conversión se pregunta en idioma de cocina, en la fila y solo cuando hace falta.** Hay tres preguntas y no más:

| La ficha mide en | El producto se compra en | Pregunta |
|---|---|---|
| gramos | litros o mililitros (o al revés) | «¿Cuánto pesa 1 litro de …?» |
| gramos | unidades (o al revés) | «¿Cuánto pesa 1 unidad de …?» |
| mililitros | unidades (o al revés) | «¿Cuántos mililitros tiene 1 unidad de …?» |

- Nunca se asume «1». Sin el dato, el vínculo se guarda igual (ya se sabe qué producto es) y queda en «Datos que faltan
  para costear»; esa línea no costea hasta tenerlo.
- La pantalla devuelve el eco con un caso de la propia ficha («20 g son 19 ml»): un error de coma se ve en el momento.
- Un valor raro pregunta, no bloquea: un litro que pese menos de 500 g o más de 1 600 g, o una unidad de menos de 1 g.
- **«Que lo pese el jefe»** manda la pregunta a «Pendientes del jefe» de esa área: es él quien tiene la balanza.
- **«Que lo diga el jefe»** hace lo mismo con «¿Con qué hacen «Ingrediente tres»?»: quien cocina sabe con qué producto
  lo hace. El jefe elige entre los productos que su área cuenta (los nombres que ya ve al contar; sin precios ni
  proveedores).
- **Lo que contesta el jefe no liga nada.** Vuelve a esta lista como sugerencia ya marcada, con «lo dijo Ana P.», y se
  acepta con el lote.

En la tablet, dentro de «Pendientes del jefe»:

```
┌ Preguntas de gerencia · Cocina (2) ──────────────────┐
│ ¿Con qué hacen «Ingrediente tres»?                   │
│   ☑ Producto P1    ☑ Producto P2    ☐ Producto P3    │
│   [ Otro… ]   [ No sé ]                    [ Listo ] │
│ ¿Cuánto pesa 1 litro de «Producto Z»?                │
│   [  1 030  ] g    [ No sé ]               [ Listo ] │
└──────────────────────────────────────────────────────┘
```

**Cuánto se aprovecha (rendimiento).**

```
Se aprovecha   [ 100 % ] [ 90 ] [ 80 ] [ 75 ] [ 70 ] [ 60 ] [ otro ]
De 1 kilo comprado, ¿cuánto llega al plato ya limpio?
```

- Viene en 100 %. Lo fijan el dueño y el contador (D-RI-5); al manager le aparece gris: «lo carga el contador».
- Para no pedirlo 136 veces, «Salud» lista solo los 12 ingredientes que más plata mueven y siguen «sin revisar».
- **Varios productos para un ingrediente** («Son todos estos»): cada uno con lo que se aprovecha de él. El costo del
  ingrediente es el promedio de lo comprado en 90 días, pesado por cantidad; el consumo real es la suma (§3.3).
- **«No se compra: agua, hielo»:** el ingrediente queda con costo cero por decisión (no es un dato que falta).
- **«En realidad es una preparación»:** abre la opción de pedirle la ficha al jefe; ese ingrediente deja de pedirse.

### 2.6 Costo por plato, con su aviso

```
┌ Recetario · Costos · Santa Teresa ──────────────────── precio: lo cobrado de verdad en 30 días ┐
│ [ Más vendidos ]   [ Más caros de hacer ]   [ Subieron 4 ]   [ Incompletos 14 ]                │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Lo que se vende     vendidos   precio     costo             % costo   margen    aviso          │
│ Plato A               212      ₡ 6 500    ₡ 2 145             33 %    ₡ 4 355   ▲ subió 6 %    │
│ Plato B               187      ₡ 5 200    ₡ 1 300             25 %    ₡ 3 900                  │
│ Bebida en botella     140      ₡ 1 800    ₡ 700               39 %    ₡ 1 100   estimado       │
│ Trago T                96      ₡ 4 000    al menos ₡ 980       —         —      incompleto     │
│                                                                                  (falta 1)     │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Al tocar un plato, **de dónde sale cada colón**:

```
┌ Plato A · versión 3, vigente desde el 02-ene ──────────────────────────────────────────┐
│ Precio cobrado ₡ 6 500 · costo ₡ 2 145 · 33 % · margen ₡ 4 355                         │
│ ▲ Subió 6 % en 30 días: «Producto U» pasó de ₡ 7 000 a ₡ 8 000 el kilo                 │
│   (+₡ 120 por plato). Esa suba toca 3 platos.                               [ Verlos ] │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ Lleva                 cantidad   costo    de dónde sale                                │
│ Ingrediente uno       120 g      ₡ 960    Producto U · ₡ 8 000 el kilo · promedio de   │
│                                           4 compras en 90 días                         │
│ Ingrediente dos        30 ml     ₡ 105    Producto Y · botella de 750 ml a ₡ 2 625     │
│ ↳ Preparación P        40 g      ₡ 480    su tanda cuesta ₡ 10 800 y rinde 900 g       │
│ Ingrediente cuatro     15 g      ₡ 600    Producto W · ₡ 32 000 el kilo · se aprovecha │
│                                           el 80 %                                      │
│ Ingrediente seis       a gusto     —      no se costea                                 │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

**Los avisos** (cuatro, y cada uno lleva a donde se arregla):

| Aviso | Cuándo | Qué muestra |
|---|---|---|
| **Incompleto** (gris) | Falta un vínculo, una conversión, un costo o una preparación sin escribir | «al menos ₡ …» y qué falta. Nunca el %, ni el margen, ni un total como si estuviera completo. No cuenta para la métrica |
| **Subió** (ámbar) | El costo de hoy es al menos 5 % y ₡ 50 mayor que hace 30 días | Qué producto subió, cuánto por plato y cuántos platos toca |
| **Sobre el tope** (rojo) | El % de costo pasa el tope de su rubro | Recién cuando el dueño fije los topes, con 4 semanas de dato (D-RI-8). Hasta entonces no hay rojo |
| **Estimado** (etiqueta) | Algún costo sale de un valor cargado a mano o de un producto sin compras recientes | Cuál |

- El precio es el neto promedio que se cobró de verdad en 30 días (trae los descuentos; D-RI-9). El costo es sin IVA,
  promedio de 90 días de las facturas (como ya decide `inv_costos`).
- Los avisos «Subió» aparecen también en el Inicio: «💰 3 platos subieron de costo».
- Lo ven el dueño, el contador y el manager de su local (D-RI-7). El personal y los jefes, nunca.

### 2.7 «Consumo por producto»: lo que se gastó contra lo que debió gastarse

Aparece **después de cada conteo**: cuando se aprueba un lugar, sus productos entran a la lista. Al aprobar el último
lugar del área: «Barra quedó anclada. El consumo del lun 21 al lun 28 está listo. **Ver consumo**». En el Inicio:
«📦 Consumo de la semana · 5 productos para mirar».

```
┌ Ver conteos · [ Conteos ] [ Stock ] [ Consumo ] ───────────────────────── [ Barra ] [ Cocina ] ┐
│ Barra · del lun 21-dic al lun 28-dic (7 días de venta)                 [ ‹ otro período ]      │
│ Cobertura:   conteo 116 de 117 productos   ·   fichas de bebida 71 % de la venta               │
│ PARCIAL: falta ligar el 29 % de la bebida vendida; lo que gastó aparece como diferencia.       │
│                                                                              [ Ligar › ]       │
│ Se gastó ₡ 1 240 000 · debió gastarse al menos ₡ 1 048 000 · diferencia hasta ₡ 192 000        │
│ Debió gastarse = lo vendido ₡ 1 010 000 + cortesías ₡ 38 000 + comida del personal ₡ 0         │
│ Costo de Barra (sin cortesías ni personal): ₡ 1 202 000                                        │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Producto             había  entró  quedó  se gastó  debió gastarse*  diferencia*      ₡        │
│ Producto X · botella  12,5    6     11      7,5         5,9            +1,6       28 800       │
│                                                                             ● para mirar       │
│ Producto V · unidad   48     24     30     42          45              −3         −2 400       │
│                                                                             ● para mirar       │
│ Producto Y · botella   8      0      5,5    2,5         2,4            +0,1        1 100       │
│                                                                   ○ dentro de lo medible       │
│ Producto Q · botella   3      0      —      —           1,2             —            —         │
│                                                     sin dato: «Bodega» quedó a medias          │
│ Producto R · botella   2      0      3     −1           0,4             —            —         │
│                                              ⚠ revisar: falta una compra o un conteo           │
│ * Con las fichas al 71 %, «debió gastarse» es un piso: una diferencia en más puede ser menor.  │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Se gastó y ninguna ficha lo lleva: 9 productos · ₡ 64 000                         [ Ver ]      │
│ Comprado y sin lugar de conteo: 31 productos                                   [ Ubicar ]      │
│ Cortesías sin detalle en la semana: 4                                  [ Decir qué fue ]       │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Cómo se lee.**

- **Se gastó** = había + entró − quedó, entre dos conteos de ese producto (§3.3). **Debió gastarse** = lo vendido por lo
  que dice cada ficha, **más** las cortesías y la comida del personal que están anotadas con su plato (§2.10): son
  producto que salió con permiso. **Diferencia** = se gastó − debió gastarse. En más: se fue producto. En menos:
  porciones chicas, una ficha que dice de más o una compra sin cargar.
- **Cortesías y personal van aparte (D-RC-7).** La diferencia del área nunca los incluye. Y el renglón «Costo de Barra»
  (o de Cocina) es lo que se gastó **menos** esos dos: es el número que usa el food cost del área. Lo que se regaló y
  lo que comió el personal se muestran en sus propios renglones y de ahí van al P&L.
- En la unidad en que se cuenta (botellas, kilos, unidades). Los colones, solo para gerencia.
- **Es la misma cuenta que ya hace la revisión.** «Ver conteos» ya muestra, lugar por lugar, «Vez pasada · Compras ·
  Consumo», y pone «—» cuando el producto está en más de un lugar (pasa con 113 de 261). Acá se suma el producto
  entero, con la misma regla y la misma ventana. Una prueba exige que, para un producto de un solo lugar, las dos
  pantallas den el mismo número; cuando el PR 10 llene «Esperado», la revisión pasa a leer la cuenta de la base.
- Orden: por la diferencia en colones, la más grande arriba, sin importar el signo.
- **«Se gastó y ninguna ficha lo lleva»:** productos contados que ninguna ficha usa. O falta ligar un ingrediente, o el
  producto no es de receta: ahí mismo se marca «no va en recetas» (ya existe) y sale del informe.
- **«Cortesías sin detalle»:** cuántas veces se marcó en el PoS una cortesía con el código genérico, que no dice qué
  se regaló. Con «Decir qué fue» se elige el plato o el trago (2 toques) y deja de ser diferencia: pasa al costo de
  cortesías. La que nadie detalla sigue contada ahí, a la vista, y queda dentro de la diferencia: nunca se inventa.

**Cobertura: dos números siempre arriba, y al pie lo que no se cuenta.**

- **Conteo:** cuántos productos del área tienen los dos conteos. Un producto cuenta si **todos sus lugares** están
  completos y aprobados en las dos fechas (D-RC-5). Si le falta uno, su fila dice por qué: «sin dato: «Bodega» quedó a
  medias», «falta aprobar «Cámara 1»», «primer conteo: falta el anterior», «hay 2 compras a confirmar».
- **Fichas:** qué parte de la venta del rubro (bebida para Barra, comida para Cocina) tiene ficha publicada y completa.
- **«Parcial»:** mientras las fichas cubran menos del 95 %, el teórico es un piso. Por eso el renglón de arriba dice
  «debió gastarse **al menos**» y «diferencia **hasta**», y las dos columnas llevan asterisco. Con 95 % o más, se saca.
- **Lo que no se cuenta:** al pie, cuántos productos comprados no tienen lugar de conteo y cuánta plata son (hoy, el
  25 % de lo comprado): «Comprado y sin lugar: 31 productos. **Ubicar**». De eso no hay consumo real.
- Lo que no se puede calcular **nunca es un cero**: es «—» con su motivo.
- **Período:** por defecto, del conteo anterior a este. Con «otro período» se elige otro conteo de partida (del 14 al
  28), que sirve para los productos que se saltaron uno.

**Margen de medida.** Una botella abierta se cuenta en cuartos: cada lectura puede errar un octavo. El margen de un
producto es medio paso por cada lugar y conteo donde se leyó, o el 3 % de lo que debió gastarse, lo que sea mayor. Lo que
cae adentro dice «dentro de lo medible» y no pide nada. El 3 % es provisorio: el umbral de negocio lo fija el dueño con 4
semanas de dato (D-RI-8).

**Antes de aprobar: «Esperado».** La revisión de cada lugar ya tiene la columna «Esperado», hoy en «—». Con el PR 10 se
llena: lo que debería haber según el conteo anterior, las compras y lo vendido (si el producto está en varios lugares,
el esperado es del total y se muestra una vez). Lo ve quien aprueba, nunca quien cuenta (D-RI-2). Si lo contado se
aleja más que el margen de medida, la fila se marca **antes de aprobar**, que es cuando todavía se puede pedir reconteo.
Muchas diferencias son un conteo mal hecho: así se arreglan el mismo día y no llegan al informe.

**El camino para investigar una diferencia** (un toque sobre la fila; los cuatro bloques quedan a la vista):

```
┌ Producto X · botella de 750 ml · del lun 21 al lun 28-dic ──────────────────────────────┐
│ Se gastó 7,5 botellas · debió gastarse al menos 5,9 · diferencia hasta +1,6 (₡ 28 800)  │
│ El conteo puede errar hasta 0,5 botella (abierta en cuartos, 2 lugares, 2 conteos).     │
├─────────────────────────────────────────────────────────────────────────────────────────┤
│ 1 · CONTEOS      Había 12,5 el lun 21   (Barra frente 4,5 · Bodega 8)                   │
│                  Quedó 11 el lun 28     (Barra frente 3 · Bodega 8)                     │
│                  ⚑ En «Barra frente» el lun 28 se confirmó un número muy distinto.      │
│                                                                      [ Ver el conteo ]  │
│ 2 · COMPRAS      Entró 6 (1 factura el mar 22) · 0 compras a confirmar [ Ver compras ]  │
│ 3 · LO VENDIDO   Trago A × 41 = 2 050 ml · Trago B × 30 = 1 350 ml                      │
│                  Trago C × 11 = 990 ml · total 4 390 ml = 5,9 botellas                  │
│                                                                     [ Ver las fichas ]  │
│ 4 · SIN LIGAR    3 códigos vendidos sin ficha podrían llevarlo (47 vendidos)            │
│                                                                              [ Ligar ]  │
├─────────────────────────────────────────────────────────────────────────────────────────┤
│ ¿Qué pasó?   [ Faltaba cargar una compra ]   [ El conteo estaba mal ]                   │
│              [ La ficha lleva más ]   [ Se rompió o se tiró ]                           │
│              [ Invitaciones o personal ]   [ Todavía no sé ]                            │
└─────────────────────────────────────────────────────────────────────────────────────────┘
```

| «¿Qué pasó?» | Qué hace |
|---|---|
| Faltaba cargar una compra | Abre las compras de ese producto en esas fechas. Cuando la compra entra, la fila se recalcula sola |
| El conteo estaba mal | Si la fecha todavía admite reconteo (hasta el día siguiente), «Pedir reconteo» (ya existe). Si no, queda anotado para mirarlo en el próximo conteo |
| La ficha lleva más | Abre la ficha para corregirla. Si «corrige un error», también recalcula esta semana |
| Se rompió o se tiró | Guarda la nota con la cantidad. No cambia el número: la merma como movimiento es otra spec |
| Invitaciones o personal | Abre «Cortesías y comida del personal» (§2.10) con el producto y las fechas ya puestos. Lo que se anota ahí es un hecho: sale de la diferencia y pasa a su renglón. Hasta que salga el PR 12, guarda solo la nota |
| Todavía no sé | La fila sigue «para mirar» |

La fila anotada pasa a «Revisado: …» con quién y cuándo, y baja de la lista «para mirar». Un número solo cambia cuando
cambia un hecho (una compra, un conteo, una ficha), nunca por una nota.

**Lo que ve el jefe** (D-RC-6, decidida), en Satori Conteo, después del conteo, en cantidades y sin colones:

```
┌ Barra · lo que más se fue esta semana ─────────────┐
│ Producto X    se gastaron 7,5 botellas             │
│               lo vendido pide 5,9                  │
│               ¿Sabés qué pasó?      [ Contestar ]  │
│ Producto V    se gastaron 42 unidades              │
│               lo vendido pide 45                   │
│               ¿Sabés qué pasó?      [ Contestar ]  │
└────────────────────────────────────────────────────┘
```

Son hasta 5 productos del área, los de mayor diferencia en cantidad relativa, y solo los que están fuera del margen de
medida. Por producto, nunca por persona. «Lo vendido pide» ya incluye las cortesías y la comida del personal anotadas:
al jefe no se le pregunta por algo que salió con permiso.

### 2.8 Por aparato y sin señal

| Pantalla | Tablet | Celular | Computadora | Sin señal |
|---|---|---|---|---|
| Recetas por revisar | Dos columnas, botones de 56 px | Una columna | Igual que la tablet | Lee las fichas ya abiertas y deja corregir; «Enviar» espera la señal |
| Para publicar | — | Tarjetas | Tabla «importada · como lo hacen» | Lee la última lista; publicar pide señal |
| Salud | — | Lista de grupos | Igual | Última lectura, con su hora |
| Ligar | — | Una tarjeta por fila | Tabla | No se liga sin señal (lo dice) |
| Costos | — | Tarjetas | Tabla | Última lectura, con su hora |
| Consumo | Lista del jefe | Tarjetas | Tabla | Último informe, «guardado hoy 11:40» |
| Cortesías y personal | Anotar, en dos columnas | Anotar · ver los renglones | Tabla con los renglones | Lo anotado se guarda en el aparato y sale con la señal (dice «sin enviar»), como el conteo |

- **Sin señal se lee todo lo último y no se escribe nada que otro tenga que aprobar**: no se encolan publicaciones ni
  vínculos (evita publicar algo viejo). Las únicas escrituras que esperan señal son el «Enviar» del jefe y lo anotado en
  «Cortesías y personal», y lo dicen.
- Lo guardado para leer se borra al cerrar sesión (en la app) o al revocar el aparato (en la tablet). En la tablet nunca
  hay costos, ni guardados ni en la respuesta del servidor.

### 2.9 Toques contados

| Recorrido | Toques | Cómo |
|---|---|---|
| Revisar una ficha sin huecos | 1 | «Así lo hacemos» (la siguiente abre sola) |
| Revisar una ficha con 2 huecos (la mediana) | 5 a 11 | Cada «¿cuál es?»: renglón y sugerencia (2) · cada «¿cuánto?»: renglón, 2 o 3 cifras y «Listo» (4 o 5; la unidad viene elegida) · «Enviar» (1). Los 2 huecos del ejemplo de §2.1: 2 + 4 + 1 = 7 |
| Escribir una preparación de 5 ingredientes | unos 45 | Por ingrediente: 3 letras, elegir, 2 cifras, «Listo» · rinde. «Se compra hecha»: 1 |
| Publicar lo revisado | 2 | Inicio → «Recetas para publicar» → «Publicar las marcadas» |
| Ligar el 40 % de la venta | 3 | Salud → «Lo que se vende» → «Ligar los marcados» |
| Ligar uno que «se parece» · «se vende tal cual» | 1 | «Sí» |
| Ligar un ingrediente con conversión | 5 a 6 | Cifras y «Listo» |
| Contestar una pregunta de gerencia (el jefe) | 2 a 6 | El producto y «Listo» · o las cifras y «Listo» |
| Deshacer cualquier lote | 1 | «Deshacer» |
| Ver de dónde sale el costo de un plato | 2 | Costos → el plato |
| De una diferencia a su causa | 3 | Inicio → «Consumo de la semana» → el producto |
| Anotar la comida del personal del turno | 3 | «Comida del personal» → «Igual que ayer» (o la comida y las porciones) → «Listo» |
| Decir qué fue una cortesía sin detalle | 2 | La cortesía → el plato o el trago |

### 2.10 Cortesías y comida del personal: un costo aparte (D-RC-7)

**Lo que decidió el dueño (20-dic), con sus palabras:** «Son un costo, se registran por separado; la comida del personal
va al P&L como costo de empleado. Las cortesías van al P&L como un costo separado, de comida o de bebida según
corresponda, para no cargarlo sobre el desempeño del área.»

**Las cuatro reglas.**

1. **Se costean con la receta.** Cada cortesía y cada comida del personal es una ficha (o un producto) por una
   cantidad. Su costo es el de la ficha ese día: solo ingredientes, sin IVA, el mismo costo que usa «Costos» (§2.6).
2. **Nunca entran en la diferencia ni en el food cost del área.** En cantidades, lo anotado se suma a «debió gastarse»:
   no aparece como producto que se fue. En colones, se resta del costo del área: Barra y Cocina se miden solo por lo que
   se vendió.
3. **Tienen renglones propios para el P&L**, por local y por mes:

| Renglón | Qué junta | A dónde va en el P&L |
|---|---|---|
| **Comida del personal** | Todo lo que comió y tomó el personal, sea de Cocina o de Barra | Costo de empleado |
| **Cortesías · comida** | Lo que se regaló y es de una ficha de Cocina (o un producto de comida) | Costo de cortesías, comida |
| **Cortesías · bebida** | Lo que se regaló y es de una ficha de Barra (o un producto de bebida) | Costo de cortesías, bebida |

4. **Lo que no dice qué fue no tiene costo.** Queda contado como «sin detalle», a la vista. No se le pone un promedio.

**De dónde sale el plato regalado.** Hay dos fuentes, y cada cosa entra por una sola.

| Fuente | Qué es | Cómo se anota | Qué hace falta |
|---|---|---|---|
| **El PoS, en ₡0 con el plato real** | La cortesía que pasa por una cuenta: el salonero marca el plato o el trago de verdad y lo deja en ₡0 | Como hoy se marca cualquier plato. No se usa más el código genérico | Nada de código: es una instrucción al equipo. Gasta con su ficha apenas el código esté ligado (PR 7) |
| **El PoS, con el código genérico** | La cortesía que igual se marcó como «cortesía» a secas | Aparece en «Cortesías sin detalle». Gerencia o el jefe tocan «Decir qué fue» y eligen el plato: queda atada a esa línea del PoS y no se cuenta dos veces | PR 12 |
| **La app, «Cortesías y comida del personal»** | Lo que no pasa por el PoS: la comida del personal de cada turno, el trago que invita la casa sin cuenta, una degustación | El jefe del área, en la tablet, o gerencia: qué fue, cuánto y para qué | PR 12 |

**La pantalla de la tablet** (Satori Conteo → «Pendientes del jefe»). Sin colones, como todo lo del aparato.

```
┌ Cocina · Cortesías y comida del personal · hoy, lun 28-dic ───────────┐
│  [ Comida del personal ]      [ Cortesía ]                            │
├───────────────────────────────────────────────────────────────────────┤
│ ¿Qué comió el personal en este turno?                                 │
│   [ Igual que ayer: «Comida del día A» × 14 porciones ]               │
│   [ Una comida del día ]  [ Un plato de la carta ]  [ Un producto ]   │
│                                                                       │
│ Anotado hoy                                                           │
│   Comida del personal · «Comida del día A» × 14 · mediodía  [ Anular ]│
│   Cortesía · «Plato A» × 2 · la marcó el PoS (mesa)                   │
└───────────────────────────────────────────────────────────────────────┘
```

- **Comida del personal.** «Una comida del día» es una ficha de preparación como cualquier otra, de un tipo propio: el
  jefe la escribe una vez (qué lleva para cuántas porciones) y después la elige y pone las porciones. «Un plato de la
  carta» o «un producto» (una bebida, una fruta) sirven para lo suelto. «Igual que ayer» repite lo último en un toque.
- **Cortesía.** El plato o el trago, la cantidad y un motivo de una lista corta (invitación de la casa · un error o una
  demora · degustación · otro, con nota). Si pasó por una cuenta, no se anota acá: va por el PoS.
- **«Anotado hoy»** muestra también lo que el PoS ya marcó en ₡0, en gris y sin poder tocarlo: así nadie lo anota de
  nuevo.
- **Anular, no borrar.** Lo anotado se puede anular hasta el día siguiente; después lo anula gerencia. Queda quién y
  cuándo.
- **Quién.** En Cocina, el jefe de Cocina; en Barra, el jefe de Barra; gerencia, cualquiera de su local. Se anota quién
  lo cargó, no quién comió: es por plato, nunca por persona.

**Lo que ve gerencia** (dueño, contador y manager de su local), dentro de «Consumo»:

```
┌ Cortesías y comida del personal · diciembre · Santa Teresa ─────────────────────┐
│ Comida del personal             ₡ 310 000    62 anotaciones                     │
│ Cortesías · comida              ₡  84 000    21 platos                          │
│ Cortesías · bebida              ₡  38 000    17 tragos                          │
│ Sin costo todavía: 3 (su ficha está incompleta)              [ Ver ]            │
│ Cortesías sin detalle: 4 (no dicen qué se regaló)            [ Decir qué fue ]  │
│ Días sin comida del personal anotada: 2                      [ Ver ]            │
└─────────────────────────────────────────────────────────────────────────────────┘
```

- Cada renglón se abre: el día, qué fue, cuánto, quién lo anotó y de dónde vino (PoS o app).
- **«Sin costo todavía»** es lo anotado cuya ficha no está publicada o tiene el costo incompleto. El monto del renglón
  dice «al menos» mientras haya alguna. Se completa solo cuando la ficha se completa.
- **«Días sin comida del personal anotada»:** si un día con venta no tiene ninguna, lo dice. Es el control de que el
  registro se hace.

**Las 107 cortesías genéricas del pasado.** No se reconstruyen ni se les inventa un costo: nadie puede saber hoy qué se
regaló. Quedan como un número, «107 cortesías sin detalle entre junio y diciembre». No tuercen nada: son anteriores al
primer período con consumo (los conteos del 14 y del 21-dic), así que no caen dentro de ninguna diferencia. El P&L de
esos meses no se toca. «Decir qué fue» se ofrece solo para las cortesías genéricas de los últimos 14 días, mientras
alguien se acuerda.

**Qué toca del P&L y del contador.**

- **No crea plata nueva: la cambia de renglón.** Lo regalado y lo comido ya está pagado en las compras, que hoy caen
  enteras en el costo de ventas. Los tres renglones salen de ahí: el costo de ventas de comida baja lo que suman
  «Comida del personal» (su parte de comida) y «Cortesías · comida»; el de bebida, lo mismo con lo suyo. El resultado
  final del mes no cambia.
- **Esta spec entrega la lectura**, por local y por mes, con los tres montos y lo que les falta. No escribe en Caja, en
  `cash_movements` ni en ningún asiento.
- **Cómo llega al P&L de la app** (módulo Finanzas) es la decisión nueva **D-RC-10**: tres renglones nuevos que se
  calculan solos (PR 13), o un informe que el contador pasa a mano.
- **Lo que hace el contador:** dice a qué cuenta va cada renglón; revisa los tres montos cada mes antes de cerrarlo; y
  define el tratamiento fiscal de la comida del personal y de las cortesías. Eso último no lo decide esta spec: acá
  solo sale el costo.
- **Mes cerrado:** una vez que el contador cierra el mes, lo que se anote o se anule después de ese mes no lo cambia:
  aparece como ajuste en el mes en que se anotó.

## 3. Modelo y esquema

Esta sección es para quien construye. **Regla de la spec madre, que no cambia: la receta guarda cantidades; todo lo que
es plata se calcula.** Nada de acá se aplica a ninguna base sin la firma del dueño.

### 3.1 Lo que ya existe y se reusa

| Qué | De dónde | Para qué acá |
|---|---|---|
| `inv_recetas`, `inv_receta_versiones`, `inv_receta_lineas`, `inv_receta_insumos`, `inv_receta_categorias`; `recetario_version_guardar`, `recetario_version_publicar`, `recetario_receta_guardar`, `recetario_insumo_guardar` | 246 | Toda la receta: versión publicada inmutable, base y variante por local, sub-recetas, sin plata. Publicar sigue pasando por estas funciones, sin tocarlas |
| `inv_receta_importacion` (`fuente`, `dudas`) y `recetario_importar_lote` | 248 | De `fuente` salen las líneas que no entraron y de `dudas`, los huecos de §2.1. El importador sigue igual |
| `inv_receta_preguntas`, `inv_receta_respuestas`, `_recetario_prioridad`, `_recetario_cierre` | 280 | Lo ya respondido se muestra en el hueco; la prioridad por venta ordena las listas |
| `inv_jefes_area`, `inv_dispositivos`, `_inv_aparato`, `_inv_conteo_empleados` | 244 | Quién es jefe y cómo entra la tablet sin usuario |
| `inv_conteo_envios`, `inv_conteo_lineas`, `inv_lugares`, `inv_producto_lugar`, `inv_stock`; la regla de `conteo/revisionLogica.ts` | 244 a 271 | Lo contado, por lugar y fecha; y la cuenta «vez pasada + compras − contado» con su ventana a la apertura, que hoy se hace por lugar |
| `inv_productos` (`unidad`, `unidad_base`, `contenido_base`), `inv_costos`, `inv_movimientos`, `inv_producto_contenido`, `inv_producto_costo_manual` | 208, 222 | Costo por unidad base, compras del período (solo lectura) y «Datos que faltan para costear» |
| `pos_productos`, `pos_ventas_productos` y las líneas del PoS con la regla de la 198 | 198 | Lo vendido por código y día: misma fuente y mismo redondeo que Ventas |
| `inv_lote` (el patrón) y `_inv_freno_baja_articulo` (el gancho, hoy vacío) | 229 | El «Deshacer» de cada lote; frenar la baja de un producto ligado |
| `src/modules/recetario/logica/` (explosión, unidades, promedio ponderado) | R1 | La cuenta de la receta, ya probada |
| `similitud` de `src/shared/fe/sugerencias.ts` | Compras | Las sugerencias se calculan en el cliente; la base vuelve a validar cada fila (sin gemela SQL de la similitud) |
| `emparejar`, `ventaPorCodigo` y `UMBRAL_PAREJA` (0,5) de `src/modules/recetario/encuesta/prioridad.ts` | 280 | La pareja código ↔ ficha por nombre que hoy solo ordena la encuesta: es la misma sugerencia de §2.4, ya probada |

### 3.2 Lo nuevo (todo lleva firma)

**Tablas.** Todas con RLS prendida, sin escritura directa (solo por funciones `security definer` con `search_path`
fijo, rol y local), con «quién y cuándo», y **sin ninguna columna de plata**.

| # | Tabla | Una fila es | Columnas clave | PR |
|---|---|---|---|---|
| N1 | `inv_receta_propuestas` | La revisión de un jefe sobre una ficha | `id` (lo pone el aparato: reintento seguro) · `receta_id` · `location_id` (desde qué local) · `sobre_version` y `sobre_huella` (sobre qué contenido se revisó) · `contenido` (líneas y rinde, con la forma que pide `recetario_version_guardar`) · `accion` (así lo hacemos · no se hace más · se compra hecha · pasar al dueño) · `estado` (abierta · enviada · publicada · devuelta · descartada) · `empleado_id` · `aparato_id` o `perfil_id` · quién resolvió, motivo de devolución, versión que quedó publicada | 3 |
| N2 | `inv_receta_retiros` | «Esta versión publicada no vale» | `version_id` · `motivo` (deshacer · corrige un error) · `corregida_por` (la versión que ocupa su lugar en todo su período; solo en «corrige un error») · `lote_id` · quién y cuándo · anulado por y cuándo | 3 |
| N3 | `inv_receta_pos` | «Esto que se vende, en este local, es…» | `location_id` · `pos_codigo` · `destino` (ficha · no gasta producto) · `receta_id` · `porciones` (por defecto 1) · `vigente_desde` (vacío = desde siempre) · `vigente` · `nombre_pos` al ligar · de dónde salió la sugerencia y su similitud · `lote_id` | 6 |
| N4 | `inv_insumo_producto` | «Este ingrediente, en este local, es este producto» | `location_id` · `insumo_id` · `destino` (producto · no se compra) · `producto_id` · `rendimiento` (0 < r ≤ 1; por defecto 1) · `rendimiento_revisado` · `conversion` (unidades base del ingrediente por 1 unidad base del producto; vacía si las bases coinciden o si todavía falta) · `conversion_origen` · `vigente` · `lote_id`. Varios vigentes por ingrediente y local | 6 |
| N5 | `inv_receta_lotes` | Un lote que se puede deshacer | `id` (lo pone el cliente) · `location_id` · `tipo` (lo que se vende · ingredientes · publicar) · qué había antes de cada fila · quién y cuándo · deshecho por y cuándo | 3 y 6 |
| N6 | `inv_consumo_notas` | «Miré esta diferencia y fue por…» (solo inserta) | `location_id` · `area` · fechas A y B · producto o ingrediente · `causa` (lista cerrada) · cantidad y nota · empleado o perfil | 11 |
| N7 | `inv_productos.receta_id` | «Este producto es una preparación de la casa» | FK a una ficha de tipo preparación (R5 de la spec madre) | Después |
| N8 | `inv_insumo_preguntas` | Una pregunta de gerencia al jefe sobre un ingrediente | `location_id` · `area` · `insumo_id` · `tipo` (con qué producto · cuánto pesa 1 litro · cuánto pesa 1 unidad · cuántos mililitros tiene 1 unidad) · `producto_id` (en las de conversión) · `estado` (pendiente · respondida · anulada) · la respuesta (los productos elegidos, el número o «no sé») · quién preguntó · empleado y aparato o perfil que contestó. La respuesta no cambia nada: vuelve como sugerencia | 6 |
| N9 | `inv_consumo_fuera_venta` | Una cortesía o una comida del personal anotada en la app, o el detalle de una cortesía genérica del PoS (solo inserta; se anula, no se borra) | `id` (lo pone el aparato: reintento seguro) · `location_id` · `dia` · `area` · `motivo` (cortesía · comida del personal) · `receta_id` o `producto_id` · `cantidad` y unidad · motivo corto y nota · la línea del PoS que detalla (única: una línea genérica se detalla una sola vez) · empleado y aparato o perfil · anulado por y cuándo | 12 |

Las tablas se crean «si no existen» y la vuelta atrás no borra decisiones de personas (regla de la 229).

**Funciones.**

| Función | Qué hace | Quién | Escribe |
|---|---|---|---|
| `_recetario_vigente(receta, local, día)` | La **única** definición de qué versión vale un día (§3.3, punto 1) | Interna | No |
| `recetario_jefe_fichas` (por aparato o por sesión) | Las fichas del área con su contenido, los huecos, lo ya respondido y la revisión abierta. Lista blanca: sin plata | Jefe vigente del área en ese local | No |
| `recetario_jefe_guardar` · `recetario_jefe_enviar` | Guarda la revisión (idempotente por `id`) y la envía | Ídem | N1 |
| `recetario_propuestas(local)` | Lo que hay para publicar: «antes y ahora» y avisos | Gerencia | No |
| `recetario_propuestas_publicar(ids, op, tipo de cambio, desde)` | Por cada una: arma el borrador de quien publica con `recetario_version_guardar` y publica con `recetario_version_publicar` (las de la 246); descarta el borrador importado que nadie tocó; una transacción, un lote | Dueño y contador (D-RC-2, decidida) | Versiones (por la 246), N1, N2, N5 |
| `recetario_propuesta_devolver` | Devuelve al jefe con motivo | Quien publica | N1 |
| `inv_receta_pos_lote` · `inv_insumo_producto_lote` | Aceptan un lote de vínculos. La base vuelve a validar cada fila. `op` hace que un reintento sin señal no duplique («ya estaba»). Las opciones que crean una ficha lo hacen por la 246 (abajo) | Dueño, contador y manager de ese local | N3, N4, N5; fichas, por la 246 |
| `inv_insumo_pregunta_crear` · `inv_insumo_preguntas_jefe` (por aparato o por sesión) · `inv_insumo_pregunta_responder` | Gerencia pregunta; el jefe ve las de su área y contesta. Lista blanca: nombres de ingredientes y de productos (el de la pregunta y los que su área cuenta); sin plata ni proveedor | Gerencia de ese local · jefe vigente del área | N8 |
| `inv_receta_lote_deshacer` | Deshace un lote; lo que cambió después no se toca y se informa | Quien lo hizo; dueño y contador, cualquiera de su local | N2 a N5 |
| `inv_recetas_salud(local)` | La métrica con sus escalones y los grupos de §2.3 | Gerencia | No |
| `inv_receta_costos(local, fecha)` | Costo por ficha y por línea, precio y margen (spec madre §5.1) | Dueño, contador, manager de su local | No |
| `inv_consumo_real(local, área, A, B)` | Por producto: había, entró, quedó, se gastó; o por qué no se puede | Gerencia | No |
| `inv_consumo_teorico(local, desde, hasta)` | Por ingrediente: lo que pide lo vendido; y las tres listas de lo que no se pudo calcular | Gerencia | No |
| `inv_consumo_producto(local, área, A, B)` | Junta las dos por grupo de consumo, con las dos coberturas | Gerencia | No |
| `inv_consumo_jefe` (por aparato o por sesión) | Hasta 5 productos del área, en cantidades | Jefe (D-RC-6, decidida) | N6 |
| `inv_fuera_venta_jefe` · `inv_fuera_venta_anotar` · `inv_fuera_venta_anular` (por aparato o por sesión) | Lo anotado hoy en el área (con lo que el PoS marcó en ₡0, solo para leer) · anota (idempotente por `id`) · anula. Lista blanca: sin plata | Jefe vigente del área · gerencia de ese local | N9 |
| `inv_fuera_venta_costo(local, desde, hasta)` | Los tres renglones (comida del personal · cortesías comida · cortesías bebida) con su costo por receta, lo que todavía no tiene costo y las cortesías sin detalle. Junta las dos fuentes sin repetir | Dueño, contador, manager de su local | No |

Con D-RC-2 decidida (el contador también publica), cambia una línea de permiso en tres funciones de la 246
(`_recetario_puede_escribir`, `recetario_insumo_guardar`, `recetario_receta_guardar`), con guarda de md5 del cuerpo
vivo. Además se llena el gancho `_inv_freno_baja_articulo`, que la 229 dejó vacío para frenos como este (si otro PR
lo llenó antes, se le suma esta condición sin sacar la suya). Ninguna otra función viva se reemplaza, y `inv_stock`
queda igual.

**Quién puede crear una ficha al ligar.** «Se vende tal cual», «Pedir la ficha» y «En realidad es una preparación»
crean una ficha, y eso pasa por las funciones de la 246 con el permiso de quien toca: el dueño, en la base; el
manager, como variante de su local (la 246 ya se lo permite); el contador, desde que el PR 3 aplique D-RC-2 (ya decidida). Hasta entonces, al
contador esas tres opciones le salen grises («lo decide el dueño o el manager») y el resto del lote lo liga igual.

**El retiro y la 246.** La 246 no conoce el retiro y no se cambia. Por eso toda lectura nueva pasa por
`_recetario_vigente`, incluida la vista de línea del personal cuando se construya. El importador y el control de
ciclos van a seguir viendo una versión retirada como «la última publicada»: es el lado seguro (no pisan nada y no
dejan pasar un ciclo). Y si se vuelve a publicar una ficha igual a su última versión, aunque esté retirada, la 246
contesta «sin cambios» y no crea otra: en ese caso se anula el retiro (para eso guarda «anulado por»).

**Numeración.** Cada migración toma su número al abrir el PR de construcción, en
`supabase/migraciones-reservadas.json` (bloque `operacion3`, 250–299). Esta spec pide siete (la séptima es la de cortesías y personal, PR 12) y al bloque le quedan nueve
libres (del 291 al 299, al 19-dic a la noche): si otros PRs los toman antes, se abre el bloque siguiente y lo ratifica
el dueño con la primera firma.

### 3.3 Las cuentas, en palabras

1. **Qué versión vale un día.** Entre las publicadas (sin contar las que se retiraron con «Deshacer»), la del
   «vigente desde» más nuevo que no pase de ese día; la variante del local si existe y, si no, la base. Si ese día
   todavía no había ninguna, vale **la primera** que se publicó (D-RC-4). Y si la que toca se retiró porque tenía un
   error, vale la que la corrigió, en todo el período de la mala: corregir la versión 2 no hace volver la 1.
2. **Qué vínculo vale un día.** Igual: el vigente con la fecha más nueva que no pase de ese día. El primero vale desde
   siempre.
3. **Lo que da un producto.** Una unidad de stock da `contenido × conversión × rendimiento` unidades del ingrediente,
   ya limpias. Un kilo que se aprovecha al 76 % da 760 g. Una botella de 750 ml da 750 ml.
4. **Costo de un ingrediente** (por gramo, mililitro o unidad, ya limpio) = costo de referencia del producto ÷ lo que da.
   Con varios productos: promedio pesado por lo comprado en 90 días.
5. **Costo de una ficha** = suma de sus líneas. Ingrediente: cantidad × costo del ingrediente. Preparación: costo de su
   tanda ÷ su rinde × cantidad. Si falta algo: «incompleto», con el parcial como «al menos».
6. **Debió gastarse** (teórico), por ingrediente = por cada día y cada código: unidades vendidas × porciones × lo que pide
   la ficha que valía ese día, abierta hasta ingredientes. Unidades: facturas cerradas, día de Costa Rica, redondeo por
   línea (la regla de la 198). Solo cuenta lo cobrado: las líneas en ₡0 de algo con ficha no entran acá, van a
   «cortesías» (punto 13).
7. **Se gastó** (real), por producto = total contado en A + compras − notas de crédito del período − total contado en B.
   El total contado es la suma de todos sus lugares, de cualquier área, y existe solo si todos están completos y
   aprobados. Se cuenta a la apertura: una compra del día A entra en el período; una del día B, en el siguiente.
8. **Grupo de consumo.** Los ingredientes y productos unidos por vínculos forman un grupo. Casi siempre es uno a uno. La
   comparación se hace **por grupo**: con un solo producto, en su unidad de conteo; con un ingrediente y varios
   productos, en la unidad del ingrediente ya limpio; con varios de los dos lados, en colones, con el detalle de cada uno.
9. **Diferencia** = real − teórico − cortesías − comida del personal (punto 13). En colones: por el costo del ingrediente, el mismo para los dos lados (es diferencia
   de cantidad, no de precio).
10. **Cobertura de fichas** = venta del rubro del área con ficha publicada y completa ÷ venta del rubro. **Cobertura del
    conteo** = productos con real ÷ productos con lugar en el área.
11. **Margen de medida** = lo mayor entre medio paso de conteo por cada lectura y el 3 % del teórico.
13. **Cortesías y comida del personal** (D-RC-7). Por ingrediente, igual que el punto 6, pero con otras unidades: las
    líneas del PoS en ₡0 de un código ligado a una ficha, más lo anotado en la app y no anulado (N9). Una línea genérica
    del PoS cuenta solo si alguien dijo qué fue. Su costo = cantidad × costo de la ficha ese día (punto 5). Se reparte en
    tres renglones: comida del personal; cortesías de comida; cortesías de bebida (según el área de la ficha o el rubro
    del producto). **Costo del área** = real en colones − esos tres, cada uno en su área: es el único costo que se usa
    para el food cost de Barra o de Cocina.
12. **Preparación contada** (después): un producto que es una preparación se desarma con su ficha: lo contado ÷ el
    rinde × lo que lleva de cada ingrediente (D-RI-4).

### 3.4 Invariantes

Se numeran RC para no confundirlas con las I1–I18 del flujo de compras (I5 sigue siendo la de `cash_movements`).

| # | Invariante |
|---|---|
| RC-1 | Ninguna tabla nueva guarda plata. Costo, margen, consumo y diferencia son lecturas |
| RC-2 | Una versión publicada no cambia (246). Corregir es publicar otra o retirarla; retirar no borra |
| RC-3 | Nada se liga, se publica ni se convierte solo: toda sugerencia la acepta una persona, y queda quién, cuándo y de dónde salió |
| RC-4 | Todo lote se deshace y deja el estado exacto de antes. Lo que cambió después no se toca, y se dice |
| RC-5 | Nunca un cero inventado: sin dato es «incompleto», «parcial» o «—», con su motivo |
| RC-6 | Dos medidas distintas sin conversión no costean ni consumen. Nunca «1» |
| RC-7 | El jefe, el personal y el aparato nunca reciben costos, precios ni montos. Se prueba sobre la respuesta del servidor, no sobre la pantalla |
| RC-8 | Todo vínculo y toda lectura llevan local. Ninguna función usa un local por defecto. Un manager de otro local recibe 42501 |
| RC-9 | El teórico y el real no escriben en `inv_movimientos` ni en `cash_movements` |
| RC-10 | Cada día de venta usa el vínculo y la versión que valían ese día |
| RC-11 | Quien revisa no publica lo suyo: el jefe propone y gerencia publica. Excepción (decisión del dueño, 21-dic; mig 299): el dueño publica también lo que revisó él |
| RC-12 | Ningún total de costo o de consumo se muestra sin su cobertura |
| RC-13 | Por producto, nunca por persona: ninguna lectura de consumo devuelve quién vendió, contó o preparó |
| RC-14 | Las cortesías y la comida del personal nunca entran en la diferencia ni en el costo de un área: se costean con la receta y van a sus tres renglones. Cada una se cuenta una sola vez (por el PoS o por la app), y la que no dice qué fue no tiene costo |

### 3.5 Permisos por rol y local

| | Jefe del área | Manager (su local) | Contador | Dueño | Resto del personal |
|---|---|---|---|---|---|
| Ver fichas sin publicar | Las de su área | Sí | Sí | Sí | No |
| Revisar y enviar («Así lo hacemos») | Sí, su área | Sí (como «Corregir yo») | Sí (ídem) | Sí | No |
| Publicar la base de la marca | No | No | D-RC-2 | Sí | No |
| Publicar la variante de un local | No | Sí, la del suyo (246) | D-RC-2 | Sí | No |
| Ligar lo que se vende · ligar ingredientes | No (se le pregunta) | Sí | Sí | Sí | No |
| «Se vende tal cual» · «Pedir la ficha» (crean una ficha) | No | Sí, en su local (246) | D-RC-2 | Sí | No |
| Fijar cuánto se aprovecha | No | No | Sí | Sí | No |
| Cargar una conversión | Sí, cuando se le pregunta | Sí | Sí | Sí | No |
| Ver costo por plato y colones | **Nunca** | Sí | Sí | Sí | **Nunca** |
| Ver consumo por producto | Hasta 5, en cantidades (D-RC-6) | Sí | Sí | Sí | No |
| Anotar una cortesía o la comida del personal | Sí, su área | Sí | Sí | Sí | No |
| Ver el costo de cortesías y de personal | **Nunca** | Sí | Sí | Sí | **Nunca** |
| Deshacer un lote | — | Los suyos | Sí | Sí | — |

- **Multi-local:** la ficha base es de la marca; los dos vínculos, las lecturas de costo y el consumo son por local.
  Qué fichas usa cada local sale de sus vínculos (lo que ese local vende y lo que eso lleva). `inv_receta_local` no se
  escribe acá: decide qué recetas lee el personal y queda para la vista de línea. Nosara sigue fuera de la app; el
  diseño la admite sin cambios y nada usa un local fijo.
- Locales estrictos (D-G28-3): sin local asignado, ninguno.
- Los permisos se prueban con un usuario real de cada rol o su JWT en `begin read only` (regla 4 de ESTADO); «Ver como»
  no sirve.

### 3.6 Privacidad

- **El personal nunca ve costos.** Las tablas nuevas no tienen plata (RC-1). El costo sale solo de funciones que exigen
  `_fe_rol_compras()` y `_fe_puede_local()`, las mismas de «Líneas y costos».
- **La tablet** entra con la credencial del aparato y un jefe vigente del área. Recibe nombres de fichas, ingredientes,
  cantidades y «% de lo que se vende»; en las preguntas, nombres de productos: el de la pregunta y los que su área ya
  cuenta. Nunca costo, precio, proveedor ni stock (lista blanca en la respuesta).
- **Las recetas son secreto del negocio:** cada jefe, solo su área y su local; lo guardado para leer se borra al revocar
  el aparato o cerrar sesión; esta spec no agrega impresión.
- **La diferencia es del producto, no de una persona** (RC-13). Quién contó sigue donde ya está: «Ver conteos», gerencia.
- **`anon`:** ninguna tabla; solo las funciones del aparato, que sin credencial válida no devuelven nada (como la 269,
  la 270 y la 280).
- **Repo público:** las fichas reales nunca pasan por el repo (como hoy con el importador). Pruebas y capturas, con
  datos ficticios.

### 3.7 I5 y lo que no se toca

Ninguna migración de esta spec escribe `cash_movements` (lo cuida `supabase/i5_cash_movements.test.ts`). No se toca
Caja, los sagrados, `fe_*`, la Bandeja ni la ingesta de facturas. `inv_movimientos` e `inv_costos` solo se leen. Las
funciones de la 246, la 248 y la 280 se llaman tal cual (salvo las tres líneas de permiso de D-RC-2). El consumo teórico
es una lectura: no existe el movimiento `consumo_teorico` (spec madre §11).

## 4. Casos borde

Todos los nombres y montos son ficticios.

| # | Caso | Regla | Ejemplo |
|---|---|---|---|
| 1 | **Sub-recetas en cadena** | Se abre hasta ingredientes (tope 4 niveles, sin ciclos) | «Plato A» lleva 120 g de Uno y 40 g de «Preparación P». P rinde 900 g y lleva 600 g de Dos y 30 g de «Preparación Q». Q rinde 500 g y lleva 400 g de Tres. Con 50 platos: Uno 6 000 g · Dos 1 333 g · Tres 53 g. Con Uno a ₡ 8 el gramo, Dos a ₡ 3 y Tres a ₡ 5: Q cuesta ₡ 4 el gramo, P ₡ 2,13, y el plato 960 + 85 = **₡ 1 045** |
| 2 | **Preparación sin escribir** | No se inventa: el plato queda «incompleto» y sus ingredientes, «parcial» | «Plato A» con P sin escribir: «al menos ₡ 960 · incompleto: falta escribir «Preparación P»» |
| 3 | **Preparación que se compra hecha** | Pasa a ser una preparación de una sola línea; los platos que la llevan no se tocan | P rinde 1 000 g y lleva 1 000 g del ingrediente «P comprada». 40 g de P son 40 g de ese producto. Si un día se hace en casa: versión nueva de P |
| 4 | **Preparación contada** (después, N7) | Se desarma en sus ingredientes | Quedan 2 000 g de P en la cámara: son 2 000 ÷ 900 × 600 = 1 333 g de Dos que no se gastaron. Hasta construirlo, la fila dice «parcial: hay preparaciones contadas» |
| 5 | **Se vende tal cual** (reventa) | Ficha de una línea, creada en un toque junto con su vínculo | «Bebida en botella» = 1 botella de 330 ml de «Producto X»: 140 vendidas son 140 botellas. «Copa» = 150 ml de una botella de 750 ml: 37 copas son 5 550 ml = 7,4 botellas |
| 6 | **No gasta producto** | Cuenta como decidido; no descuenta nada | «PERSONAS» × 1 530 en ₡0 → 0. Igual: propina, envío, tarjeta de regalo |
| 7 | **Cortesía en ₡0** | Con el plato real: gasta con su ficha, va al renglón «cortesías» (comida o bebida) y no entra en la diferencia del área (D-RC-7). Con un código genérico: no dice qué se regaló hasta que alguien toque «Decir qué fue» | «Plato A» × 3 en ₡0 → 360 g de Uno, a «Cortesías · comida». «CORTESÍA» × 4 → nada; suma a «cortesías sin detalle: 4» y sigue en la diferencia. Si de una se dice «fue un Trago B», pasa a «Cortesías · bebida» y quedan 3 |
| 8 | **Varios productos para un ingrediente** | Costo pesado por lo comprado; real sumado; cada producto con lo que se aprovecha | «Ingrediente tres» ← P1 (se aprovecha 76 %, 30 kg a ₡ 6 000 el kilo) y P2 (70 %, 10 kg a ₡ 5 000): dan 22,8 + 7 = 29,8 kg limpios por ₡ 230 000 → **₡ 7 718 el kilo limpio**. Se gastaron 9 kg de P1 y 3 de P2 = 8,94 kg limpios; lo vendido pide 8,4 → +0,54 kg (₡ 4 168) |
| 9 | **Un producto para dos ingredientes** | Un solo grupo de consumo, en la unidad del producto | «Ingrediente J», que la ficha mide en mililitros (1 kilo del producto da 450 ml), e «Ingrediente K», que mide en unidades (cada una pesa 80 g), salen del mismo producto por kilo. Lo vendido pide 3 000 ml de J y 30 unidades de K = 6,67 + 2,4 = 9,07 kg; se gastaron 10 → +0,93 kg |
| 10 | **Un código del PoS cambia de significado** | El vínculo tiene fecha; cambiar el nombre en el PoS dispara un aviso | El 1042 era «Plato A»; desde el 15-ene el PoS lo usa para «Plato B». Aviso en Salud: «El 1042 cambió de nombre el 15-ene. ¿Sigue siendo la misma ficha?» → «No: desde el 15-ene es Plato B». Lo vendido del 11 al 14 gasta A; del 15 en adelante, B. Medido: pasó con 3 códigos en un año |
| 11 | **Versión nueva con fecha** | Cada venta usa la versión de su día | v1 lleva 120 g; v2, 100 g desde el lun 4-ene. Semana anterior: 70 platos × 120 = 8 400 g. Semana siguiente: 80 × 100 = 8 000 g (con v1 serían 9 600) |
| 12 | **Corrige un error** | Retira la versión mala, y la corrección ocupa su lugar en todo el período en que valió | v1 decía 12 g por error; se corrige a 120 g como «error»: los 70 platos de la semana pasada piden 8 400 g, no 840. Si la mala era la v2 (desde el lun 11-ene) y se corrige el vie 22: lo vendido del 11 al 21 usa la corrección, no la v1 |
| 13 | **Ficha publicada después de la venta** | Vale la primera versión (D-RC-4), y se dice | La ficha se publica el 8-ene; el consumo del 28-dic al 4-ene la usa: «con la ficha publicada el 8-ene» |
| 14 | **Unidades sin conversión** | No costea ni consume hasta tener el dato. Nunca «1» | Ingrediente en gramos, producto por litro. Sin dato: «falta saber cuánto pesa 1 litro». Con 1 litro = 1 030 g y el litro a ₡ 4 120: el gramo cuesta ₡ 4; 20 g = ₡ 80 = 19,4 ml |
| 15 | **Ficha incompleta** | Costea y descuenta lo que sabe, marcada; no entra a «costo confiable» ni a la cobertura | 3 de 4 líneas: «al menos ₡ 1 045 · incompleto: falta 1» |
| 16 | **Ingrediente que no se compra** | Costo cero por decisión; no es un faltante | Agua, hielo |
| 17 | **Combo que lleva otro plato** (6 fichas) | La 246 solo deja llevar preparaciones. Se publica con el aviso «lleva otro plato: esa parte no se costea» | Para después: que un código pueda ser varias fichas («1 de A + 1 de B»). Si el cliente elige qué lleva (por ejemplo, 4 piezas entre 8), una ficha promedio que escribe el jefe |
| 18 | **Media porción · dos por uno** | El vínculo lleva porciones | «Media de A» → 0,5. «2 × 1 de Trago T» → 2: se cobra uno y se gastan dos |
| 19 | **La ficha cambia en Drive después de revisada** | Desde que se revisa en la app, manda la app (D-RC-1) | Antes de publicar, el importador todavía puede actualizar el borrador importado: la revisión lo nota («cambió en Drive después de esta revisión») y decide quien publica. Después de publicar desde la app, el importador ya no la toca («en conflicto»). Una ficha nueva en Drive entra como siempre |
| 20 | **Extras y modificadores** | Un extra con código propio se liga como cualquier venta; un modificador sin código no llega | «Extra de Uno» = 30 g. «Sin cebolla» no resta nada |
| 21 | **Producto en dos lugares, uno a medias** | Sin total: no se usa un lugar solo | «sin dato: «Bodega» quedó a medias» |
| 22 | **Consumo negativo** | No entra a los totales; va a Pendientes (D-A6) | Había 2, entró 0, quedó 3 → −1: «revisar: falta una compra o un conteo» |
| 23 | **Compra «a confirmar»** | No suma (regla de hoy), y la fila lo dice | «hay 2 compras a confirmar»: la diferencia puede ser eso |
| 24 | **Botella abierta** | Margen de medida | 2 lugares × 2 conteos × un octavo = media botella |
| 25 | **Deshacer con cambios posteriores** | No pisa lo que alguien cambió después | «48 deshechos; 3 se cambiaron después y quedaron como están» |
| 26 | **Dos jefes, la misma ficha** | Una revisión abierta por ficha | El segundo sigue la del primero y ve «la empezó Ana P.» |
| 27 | **Producto ligado que se da de baja o se pasa a otro** | El gancho de la 229 frena las dos cosas hasta que el ingrediente quede ligado al producto que sigue (un toque en «Ligar ingredientes») | «Este producto lo usa el ingrediente «Uno»: ligá «Uno» al producto que queda y probá de nuevo» |
| 28 | **Dos ingredientes que son el mismo** | Ligados al mismo producto quedan en un grupo; unirlos en el glosario es del dueño (246) | «Ingrediente L» e «Ingrediente L grande» → el mismo producto |
| 29 | **Venta después de medianoche** | Día de calendario de Costa Rica, como Ventas | Medido: 0,1 % de las facturas de 90 días cae entre las 0 y las 6 h |
| 30 | **Producto con lugares en Barra y en Cocina** | Un solo consumo por producto, con todos sus lugares de las dos áreas y las mismas dos fechas; sale en las dos listas, marcado | Medido: hoy no hay ninguno (117 solo en Barra y 144 solo en Cocina). Si un día lo hay, la fila dice «también se cuenta en Cocina» y espera los dos conteos |
| 31 | **Lo mismo anotado dos veces** (el PoS en ₡0 y la app) | La pantalla muestra lo que el PoS ya marcó; si igual se anota, gerencia ve «posible repetido: mismo plato, mismo día» y anula uno. Nunca se anula solo | «Plato A» × 2 en ₡0 por el PoS y «Plato A» × 2 anotado a mano el mismo día → aviso |
| 32 | **Comida del personal con una ficha incompleta** | Cuenta en cantidades para lo que sí está escrito; su costo dice «al menos» y suma a «sin costo todavía» | «Comida del día A» lleva 3 ingredientes y uno sin producto → costo «al menos ₡ 9 000» |
| 33 | **Trago que toma el personal** | Va a «Comida del personal» (costo de empleado), no a cortesías: lo decide el motivo, no el área. Sale del costo de Barra | 6 bebidas anotadas como «personal» → costo de empleado; Barra no las carga |
| 34 | **Se anota después de cerrado el mes** | No cambia el mes cerrado: aparece como ajuste en el mes en que se anotó | Una cortesía del 30-ene detallada el 6-feb, con enero ya cerrado → ajuste en febrero |

## 5. Plan de PRs por fases chicas

Trece PRs: los once del plan original, en el mismo orden (D-RC-8, opción (a), decidida el 20-dic), más dos que salen de
D-RC-7. Cada uno deja algo que se usa el mismo día en que sale. Tres caminos de trabajo humano corren **en paralelo**
porque no dependen entre sí: los jefes revisan fichas, el contador liga, y el conteo da consumo real. Como máximo tres
agentes a la vez.

**Paso 0, sin código:** «Actualizar preguntas y prioridad» y prender la encuesta «Recetas · lo que falta»; revisar y
aprobar los lugares completos de los conteos del 14 y del 21-dic; y avisar al equipo que cada cortesía se marca en el
PoS con el plato o el trago real en ₡0.

| PR | Qué entra | Valor apenas sale | Riesgo | Firma | Validación física |
|---|---|---|---|---|---|
| **1** · Ver las fichas | Recetario → «Fichas» en solo lectura: las 145 con su estado, sus líneas, lo que no entró y de dónde vino. Sin migración (lo que no entró lo leen el dueño y el contador, como deja la 248; el manager ve las líneas del borrador) | El dueño ve por primera vez qué se importó y qué le falta a cada una | Bajo | No (OK de merge) | No (gerencia) |
| **2** · Consumo real por producto | `inv_consumo_real` (ancla por producto) y la vista «Consumo» con había, entró, quedó, se gastó y colones. «Debió gastarse» dice «—» | «Cuánto se gastó de cada producto esta semana y cuánta plata es», desde el segundo conteo y sin ninguna ficha | Medio | 🖊️ (función nueva que lee costos; D-RC-5) | No |
| **3** · Esquema de «revisar y publicar» | N1, N2, N5, `_recetario_vigente` y las funciones del jefe y de publicar. Sin pantalla | Habilita el 4 y el 5 | Alto | 🖊️ (esquema, permisos, lo que lee el aparato) | No |
| **4** · La pantalla del jefe | «Recetas por revisar» en Satori Conteo (dentro de «Pendientes del jefe» si el #585 ya salió) y en Recetario | Los jefes confirman sus fichas en la tablet; las respuestas dejan de pasar por el coordinador | Medio | OK de merge | 👁️ Sí: el dueño, con la tablet de cocina |
| **5** · Para publicar | Publicar en lote, devolver, corregir, deshacer; renglón en el Inicio | Fichas publicadas: el dueño cierra el circuito en 2 toques | Medio | OK de merge | No |
| **6** · Esquema de vínculos | N3, N4, N8, lotes, `inv_recetas_salud`; el gancho de baja de producto | Habilita el 7 y el 8 | Alto | 🖊️ | No |
| **7** · Salud y ligar lo que se vende | La pantalla de Salud y el lote de §2.4 | La venta con decisión pasa de 0 % a cerca de 40 % en 3 toques y a cerca de 80 % en una sesión; lo que se vende sin ficha le llega al jefe | Medio | OK de merge | No |
| **8** · Ligar ingredientes | El lote de §2.5, con conversión, «se aprovecha» y las preguntas al jefe | Las fichas publicadas empiezan a tener costo | Medio | OK de merge | No (las preguntas entran en la pantalla del jefe ya validada en el 4; las recorre un agente por rol) |
| **9** · Costo por plato | `inv_receta_costos`, la vista «Costos» y los avisos | Cuánto cuesta cada plato hoy, de dónde sale y qué subió. Ya se mide la métrica | Alto | 🖊️ (lee costos y precios) | No. Juez: el contador con 10 fichas |
| **10** · Debió gastarse y diferencia | `inv_consumo_teorico`, `inv_consumo_producto`; columnas, cobertura, «parcial», margen de medida, el camino para investigar y «Esperado» en la revisión del conteo. Las líneas del PoS en ₡0 con su plato ya salen de la diferencia y van a «cortesías» (comida o bebida) | «En qué producto se me va la plata», diciendo qué parte está cubierta | Alto | 🖊️ | No. Juez: un día recalculado por un verificador |
| **11** · El jefe ve lo suyo, y las causas | `inv_consumo_jefe`, N6, la lista del jefe y «¿Qué pasó?» | Quien puede corregir la porción se entera, en cantidades; cada diferencia queda con su causa | Medio | 🖊️ (amplía lo que lee la tablet; D-RC-6) | 👁️ Sí |
| **12** · Cortesías y comida del personal | N9 y sus funciones; la pantalla de la tablet y la de gerencia; «Decir qué fue»; los tres renglones con su costo por receta; el «Costo del área» sin ellos | La comida del personal y lo que se regala fuera del PoS dejan de cargarse al área; los tres montos del mes, listos para el contador | Medio | 🖊️ (tabla nueva, amplía lo que lee y escribe la tablet, lee costos; D-RC-7 y D-RC-9) | 👁️ Sí: el dueño, con la tablet de cocina |
| **13** · Los tres renglones en el P&L | En Finanzas: «Comida del personal» (costo de empleado) y «Cortesías» de comida y de bebida, restados del costo de ventas de cada uno. Solo si se elige D-RC-10 (a) | El P&L muestra el costo de cada área limpio y los dos costos aparte, sin que nadie pase números a mano | Alto (cambia cómo se muestra plata) | 🖊️ (D-RC-10; las cuentas las nombra el contador) | No. Juez: el contador con un mes |

**Criterio de aceptación y prueba que muerde** (la mutación que tiene que hacer caer una prueba):

| PR | Criterio de aceptación | Prueba que muerde |
|---|---|---|
| 1 | Los conteos de la pantalla son los de §1.3 (145 · 101 · 44 · 104 líneas marcadas). Ninguna clave de plata en la respuesta | Sacar la unión con la ficha de origen → una ficha con líneas afuera se ve «completa» → cae |
| 2 | Un producto recalculado a mano por el contador da igual. Un producto de un solo lugar da lo mismo que la columna «Consumo» de la revisión. Con los lugares completos del 14-dic aprobados, ese día tienen total 87 de 144 productos en Cocina y 117 de 117 en Barra. El negativo sale marcado. P2 con el triple de conteos, menos de 2 s | Tratar un lugar a medias como completo → cae · sumar una compra «a confirmar» → cae · poner una compra del día B dentro del período → cae · manager de otro local → 42501 |
| 3 | Publicar dos veces la misma revisión deja una sola versión. Deshacer deja la ficha sin versión vigente y la historia intacta. La respuesta del aparato no trae plata. La batería de la 246 sigue verde | Dejar publicar al que revisó → cae · permitir cambiar una publicada → cae · quitar el filtro de área → cae · ignorar el retiro al buscar la vigente → cae · que al corregir un error de la versión 2 vuelva a valer la 1 en ese período → cae |
| 4 | Una ficha sin huecos se envía en 1 toque; resolver los 2 huecos del ejemplo de §2.1 y enviar son 7. Sin señal no se pierde lo corregido. Lo respondido en la encuesta aparece cargado | Ofrecer una unidad de otra medida → cae · dar por enviado algo sin señal → cae · costo en la respuesta con la credencial real → cae |
| 5 | 8 fichas en un toque son 8 versiones y un lote. «Deshacer» vuelve exacto. Una con aviso no viene marcada | Que el deshacer deje una versión vigente → cae · que una con aviso entre marcada → cae |
| 6 | El mismo lote dos veces da «ya estaba». Deshacer deja el estado exacto. Bases distintas sin conversión: «falta un dato» y no costea. P2 con 300 fichas y 700 códigos, menos de 2 s | Tratar «sin conversión» como 1 → cae · que el deshacer pise un cambio posterior → cae · ligar un código que no es de ese local → rechazo |
| 7 | Los 69 códigos del 80 % quedan con decisión en una sesión. Las secciones dan los números medidos (46 · 64 · 53). La métrica sube al ligar | Que venga marcado algo que solo «se parece» → cae · «se vende tal cual» sin crear el vínculo con el producto → cae |
| 8 | Las tres preguntas con su eco. «Se aprovecha» solo lo cambian dueño y contador. «Que lo pese el jefe» y «Que lo diga el jefe» llegan a su lista, y lo que contesta vuelve como sugerencia marcada | Aceptar 0 o más de 100 % → cae · que el eco no cambie al cambiar el número → cae · que la respuesta del jefe ligue sola → cae · que la pregunta llegue al aparato con un costo o un proveedor → cae |
| 9 | 10 fichas contra el cálculo a mano del contador: 1 % o menos. Cambia el costo de un producto y cambia el plato sin tocar la ficha. Una versión vieja conserva su costo | Línea sin producto tratada como cero → cae · onza a 29,57 → cae · sin «se aprovecha» → cae · el JWT de cocina o de un salonero recibe algo → cae |
| 10 | El doble de ventas da el doble de teórico. Un código sin decisión no descuenta y baja la cobertura. Con fichas al 70 %, la pantalla dice «parcial», «al menos» y «hasta». P2 con 3 meses, menos de 3 s | Usar la versión de hoy para una venta anterior a un cambio con fecha → cae · ignorar el retiro → cae · mostrar un total sin cobertura → cae |
| 11 | La respuesta del aparato no trae colones. Como máximo 5 productos, todos fuera del margen de medida | Devolver un colón al aparato → cae · listar un producto de la otra área → cae |
| 12 | Anotar la comida del turno son 3 toques. La respuesta del aparato no trae colones. Una cortesía del PoS en ₡0 y lo anotado en la app suman una sola vez. Los tres renglones dan igual que el cálculo a mano del contador con 10 anotaciones. Sin señal no se pierde lo anotado | Sumar una cortesía a la diferencia del área → cae · dejar el costo del área sin restarlas → cae · contar una anulada → cae · detallar dos veces la misma línea genérica → rechazo · ponerle costo a una «sin detalle» → cae · mandar un trago del personal a «cortesías» → cae · un colón al aparato → cae |
| 13 | El resultado del mes es el mismo antes y después. Costo de ventas de comida + de bebida + los tres renglones = el costo de ventas de antes. Un mes cerrado no cambia | Sumar los renglones sin restarlos del costo de ventas → cae (el total cambia) · cambiar un mes cerrado → cae · manager de otro local → 42501 |

```
Jefes      revisar fichas (4) ──► publicar (5) ───┐
Contador   ligar lo que se vende (7) ─────────────┼─► costo (9) ────┐
Contador   ligar ingredientes (8) ────────────────┘                 │
Conteo     consumo real por producto (2) ───────────────────────────┴─► diferencia (10) ─► el jefe (11)
Aparte     costo (9) ─► cortesías y comida del personal (12) ─► los tres renglones en el P&L (13)
Antes:     ver las fichas (1) · esquema de revisar y publicar (3) · esquema de vínculos (6)
```

- **Orden:** 1, 2 y 3 arrancan juntos (D-RC-8). Después, 4, 5 y 6. Después, 7 y 8. Después 9, 10 y 11. El 12 necesita
  el 9 (costo) y puede ir junto con el 10; el 13 va último y espera a D-RC-10.
- **Cortesías, mientras tanto:** desde el PR 10, lo que el PoS marca en ₡0 con su plato ya queda fuera de la diferencia.
  Lo que no pasa por el PoS (sobre todo la comida del personal) recién se separa con el 12: hasta ese día, el informe
  dice «la comida del personal todavía no se anota: está dentro de la diferencia de Cocina».
- **Contra la spec madre:** su R4 (vista de línea para el personal) queda afuera de esta spec; R5 es el 6 y el 9; R6 es
  el 7 y el 8; R7 es el 9; el consumo teórico de R8 es el 10; V1 (consumo real y diferencia) es el 2 y el 10. El food
  cost por período de R8 y de V1 queda para después.
- **Guías:** cada PR que cambia pantallas actualiza su guía en el mismo PR (6.16 para la tablet y «Ver conteos»; el
  Recetario estrena la suya; la fila de Inventario del INVENTARIO).
- **Staging:** las pantallas las recorre un agente por rol (lección bb). Al dueño se le piden solo las firmas y las dos
  validaciones físicas de la tablet.
- **Después, sin orden firme:** el informe de food cost por período, teórico y real (§5.2 de la spec madre) ·
  preparaciones contadas que se desarman (N7) · un código que es varias fichas (combos) ·
  cuánto se aprovecha **medido** (V2 de la spec madre) · topes por rubro (D-RI-8) · retirar las pestañas viejas
  «Recetas», «Consumo» y «Food Cost» y `depleteOrderInventory` (V3) · la vista de línea con alérgenos (R4) · el botón
  de merma (el de cortesías ya es el PR 12).

## 6. Riesgos y qué NO hace

| Riesgo | Mitigación |
|---|---|
| La revisión no se termina: es trabajo de personas | Ordenada por venta: detrás de los 69 códigos del 80 % hay 42 fichas de plato y 44 preparaciones; un minuto por ficha; la encuesta como puente; el dueño ve «Con el jefe: 45» y la métrica semanal |
| 36 preparaciones sin escribir frenan a los platos más vendidos | Van primeras en la lista del jefe. Unos 3 minutos cada una en la tablet; «se compra hecha» es un toque; las que ya están escritas en otro lado entran por «Importar fichas» |
| El jefe toca «Así lo hacemos» sin mirar | El dueño ve «igual a la ficha» y puede devolver; el contador pesa 10 fichas al azar; después, la diferencia por producto lo delata |
| Un lote de sugerencias mal aceptado | Solo viene marcado «mismo nombre»; la evidencia está en la fila; «Deshacer»; muestra de 30 códigos por un verificador |
| Una conversión o un «se aprovecha» mal cargados | Eco con un caso de la ficha; valores raros preguntan; quién y cuándo; lista de los 12 que más plata mueven |
| Los conteos no anclan | Ancla por producto (D-RC-5); la fila dice qué lugar falta; meta de lugares aprobados el mismo día |
| Publicar con faltantes y que alguien lea un costo incompleto como completo | «Incompleto» nunca muestra % ni margen; dice «al menos»; no cuenta para la métrica |
| Cortesías y comida del personal sin rastro, cargadas al área | Costo aparte con receta (D-RC-7, §2.10): el PoS en ₡0 con el plato real y el registro en la app; «cortesías sin detalle» y «días sin comida del personal anotada», a la vista |
| El registro de comida del personal no se hace, o se usa para tapar una diferencia | 3 toques e «Igual que ayer»; aviso de días sin anotar; cada anotación con quién y cuándo; gerencia ve el total del mes y lo compara con la cantidad de personal por turno; se anula, no se borra |
| Una cortesía contada dos veces (PoS y app) | La pantalla muestra lo que el PoS ya marcó; aviso de «posible repetido»; una línea genérica se detalla una sola vez |
| La diferencia leída como acusación | Por producto, nunca por persona; primero el contador; al jefe, en cantidades y desde la segunda semana |
| La tablet sin usuario recibe recetas | Solo su área y su local, con credencial vigente y jefe marcado; nunca plata; se prueba la respuesta |
| Dos fuentes: Drive y la app | Desde que una ficha se revisa en la app, manda la app; el importador no pisa; aviso «cambió en Drive» |
| Un código del PoS cambia de significado | Aviso por cambio de nombre; vínculo con fecha |
| Una factura fechada antes del conteo que llegó después (o al revés) | Se usa la fecha de recepción cuando existe (regla de la 244); el bloque de compras muestra las dos fechas |
| Lo que se aprovecha cambia por especie o por temporada | Cada producto con su valor; medirlo es la fase V2 |
| Preparaciones contadas todavía no se desarman | La fila dice «parcial: hay preparaciones contadas»; hoy casi no se cuentan (1 producto) |
| Combos con elecciones del cliente | Ficha promedio; queda dicho en la ficha |
| Rendimiento del sistema | Volumen chico; P2 con el triple antes de cada firma |
| Quedan pocos números de migración en el bloque | Se abre el siguiente con la primera firma |

**Qué NO hace esta spec.**

- No descuenta stock por venta ni escribe en el ledger: el teórico es una lectura.
- No toca Caja, `cash_movements`, los sagrados, la ingesta de facturas ni la Bandeja.
- No hace la vista de línea para el personal (paso a paso, escalar, fotos, alérgenos, PDF): es la R4 de la spec madre.
- No confirma alérgenos: siguen «por confirmar» (D7 del 30-nov).
- No hace merma, traspasos ni pedido sugerido.
- No hace asientos ni decide el tratamiento fiscal de la comida del personal o de las cortesías: entrega el costo; las
  cuentas y lo fiscal son del contador.
- No le pone costo a las 107 cortesías genéricas del pasado ni cambia el P&L de meses anteriores.
- No registra quién comió ni a quién se le regaló.
- No arma el informe de food cost % por período (teórico y real, mensual sellado y semanal provisorio: §5.2 de la spec
  madre y D-RI-10). Usa las mismas lecturas de los PR 9, 10 y 2, y sale después.
- No registra la producción de tandas (D-RI-4).
- No fija topes de costo ni umbrales de varianza: van con 4 semanas de dato (D-RI-8).
- No liga, publica ni convierte nada sola, y no usa IA para inventar una receta.
- No importa los costos de las planillas: el costo sale de las facturas.
- No suma a Nosara ni cambia nada del PoS.
- No muestra costos, precios ni colones al personal ni a los jefes.

## 7. Decisiones para el dueño

**Decididas el 20-dic** (pop-up, entre las 00:30 y las 01:30, hora de Costa Rica). Decidir fija el diseño; **no firma
ninguna migración**: cada PR con 🖊️ de §5 pide su firma con el SHA.

| # | Decisión | Opciones | Por qué la primera | ¿Firma? | Qué se decidió |
|---|---|---|---|---|---|
| **D-RC-1** | Cómo se completan las fichas | **(a)** En la app: el jefe revisa ficha por ficha en la tablet; la encuesta se prende ya como puente y Drive queda como archivo · (b) Solo la encuesta, y el coordinador pasa las respuestas con firma (como hoy) · (c) Seguir completando en Drive y reimportar | Quien sabe la receta la confirma entera y nadie copia respuestas a mano. Hoy hay 218 dudas y 104 líneas afuera | Sí (cambia la elección del 18-dic) | **(a)** · decidida 20-dic |
| **D-RC-2** | Quién publica la base de la marca | **(a)** El dueño y el contador · (b) Solo el dueño (D4 del 30-nov) | No depende de una sola persona y el jefe ya revisó. Con (b) publicar alcanza igual (son 2 toques por semana), pero el contador, mientras liga, no puede marcar «se vende tal cual» ni pedir una ficha: esas filas (cerca de un cuarto de la venta) le quedan al dueño o al manager | Sí (permiso; cambia D4) | **(a)** · decidida 20-dic |
| **D-RC-3** | Publicar una ficha a la que le falta algo | **(a)** Sí: se publica lo que el jefe confirmó y el costo dice «incompleto» hasta completar · (b) No: solo completas | Con (b), 47 de 76 platos esperan a que se escriban 44 preparaciones. La 246 ya lo permite | No | **(a)** · decidida 20-dic |
| **D-RC-4** | Desde cuándo vale una ficha | **(a)** La primera versión vale también para lo vendido antes de publicarla; al corregir se elige «corrige un error» o «cambia desde hoy» · (b) Cada ficha vale solo desde el día en que se publica | Con (b), las primeras semanas no tienen «debió gastarse» y un error corregido sigue torciendo lo pasado | Sí (regla de cálculo; agrega el «retiro») | **(a)** · decidida 20-dic |
| **D-RC-5** | Cuándo un producto tiene consumo | **(a)** Cuando todos **sus** lugares están completos y aprobados en las dos fechas, aunque al área le falte otro lugar; el informe dice «parcial» · (b) Solo con toda el área completa (regla de hoy) | El 14-dic: con (b), Cocina 0 de 144 productos; con (a), 87 | Sí (regla de cálculo distinta a la de la 244; `inv_stock` no cambia) | **(a)** · decidida 20-dic |
| **D-RC-6** | ¿El jefe ve las diferencias de su área? | **(a)** Sí: hasta 5 productos, en cantidades y sin plata, desde la segunda semana, después de que el contador revise la primera · (b) No, solo gerencia · (c) Sí, desde el primer informe | Es quien puede corregir la porción; la primera semana sirve para sacar errores de carga antes de mostrarla | Sí (lo ve el personal) | **(a)** · decidida 20-dic |
| **D-RC-7** | Cortesías y comida del personal | (a) Marcar en el PoS el plato real en ₡0 y, después, un botón en la app · (b) Solo el botón · (c) Dejarlo como diferencia | El dueño no eligió ninguna de las tres: escribió la suya | Sí (tabla nueva y lo que lee la tablet: PR 12) | **Texto del dueño** · decidida 20-dic: «Son un costo, se registran por separado; la comida del personal va al P&L como costo de empleado. Las cortesías van al P&L como un costo separado, de comida o de bebida según corresponda, para no cargarlo sobre el desempeño del área.» Diseño en §2.10 |
| **D-RC-8** | Por dónde se arranca | **(a)** En paralelo: «Ver las fichas» y «Consumo real» (salen en días y no dependen de recetas) junto con el esquema de «revisar y publicar» · (b) Primero todas las recetas y después el consumo · (c) Solo el consumo real por ahora | Hay valor en la primera semana y los jefes no quedan esperando | No (cada PR pide la suya) | **(a)** · decidida 20-dic (01:30; antes, a las 00:30, había salido (b) por error) |

**Abiertas** (salen de D-RC-7). La opción recomendada va primero. «Firma» = toca esquema, permisos o una regla ya
firmada. Ninguna frena los PR 1 a 11.

| # | Decisión | Opciones | Por qué la primera | ¿Firma? |
|---|---|---|---|---|
| **D-RC-9** · decidida 20-dic: (a) | Quién anota la comida del personal, y dónde | **(a)** El jefe de Cocina (y el de Barra, lo suyo), en la tablet, una vez por turno; gerencia puede anotar y anular · (b) Solo gerencia, en la app · (c) En el PoS, en una cuenta «Personal» en ₡0 | Lo sabe quien la cocina y son 3 toques; no hay que tocar el PoS, y lo que se come casi nunca es un plato de la carta | Sí (lo ve el personal; amplía lo que escribe la tablet) |
| **D-RC-10** · decidida 20-dic: (a) | Cómo llegan los tres renglones al P&L | **(a)** El P&L de la app (Finanzas) los muestra solos, restados del costo de ventas de comida y de bebida; el contador dice a qué cuenta va cada uno (PR 13) · (b) Solo un informe mensual, y el contador lo pasa a mano | Nadie copia números y el resultado del mes no cambia. Con (b) alcanza para empezar: es lo que hay desde el PR 12 hasta que salga el 13 | Sí (cambia cómo se muestra plata; lo valida el contador) |

## 8. Métricas a 30 días

Se miden cada semana, en solo lectura. El SQL de cada una entra a `docs/BASE-PROFUNDIDAD.md` con el PR que crea sus
tablas.

| Métrica | Hoy | Meta a 30 días |
|---|---|---|
| **Venta con costo confiable** (la métrica, E3) | 0 % | ≥ 50 %; y ≥ 80 % a las 4 semanas de abrir «Salud» (meta firmada) |
| Venta con decisión (E1) | 0 % | ≥ 90 % (los 69 códigos del 80 %: todos) |
| Venta con ficha publicada (E2) | 0 % | ≥ 70 % |
| Fichas revisadas por los jefes | 0 de 101 | Las 86 que están detrás del 80 % de la venta (42 platos y 44 preparaciones) |
| Fichas publicadas | 0 | ≥ 60 |
| Preparaciones sin escribir | 44 (36 frenan a los más vendidos) | ≤ 10, y ninguna de esas 36 |
| Ingredientes con producto · líneas cubiertas | 0 de 136 · 0 % | ≥ 100 · ≥ 85 % |
| «Se aprovecha» revisado en los 12 que más plata mueven | 0 | 12 |
| Costo de 10 fichas contra el cálculo a mano del contador | — | Diferencia ≤ 1 % |
| Productos con consumo real en cada informe | 0 | ≥ 90 % de los que tienen lugar |
| Lugares aprobados el mismo día del conteo | 0 de 17 (14-dic) | 100 % |
| Cobertura de fichas en el informe: Barra · Cocina | 0 % · 0 % | ≥ 90 % · ≥ 70 % |
| Diferencias «para mirar» con causa anotada en la semana | — | ≥ 80 % |
| Tiempo por ficha revisada (mediana, de abrir a enviar) | — | ≤ 90 segundos |
| Fichas devueltas por el dueño | — | ≤ 15 % de las enviadas |
| Lotes deshechos | — | Se anota; más de 1 de cada 10 pide revisar las sugerencias |
| Diferencia sin explicar ÷ debió gastarse, por área | — | Se empieza a medir; la meta, con 4 semanas de dato (D-RI-8) |
| Cortesías del PoS que dicen qué se regaló (plato real en ₡0 o detalladas) | 0 de 107 en 6 meses | ≥ 90 % de las del mes |
| Días con venta y con la comida del personal anotada (desde el PR 12) | 0 | ≥ 90 % |

## 9. Contra el mercado

Lo que hacen, según su propia documentación (no es evidencia independiente), y dónde queda esta spec. «No lo describe»
quiere decir que la documentación consultada no lo menciona: puede existir.

| | Toast (xtraCHEF) | Square | MarketMan | Invu | Satori (esta spec) |
|---|---|---|---|---|---|
| Ligar lo que se vende con su receta | Uno por uno, en una pantalla de mapeo; no describe sugerencias ni deshacer; arranque con los 10 más vendidos | «Recipes» (beta): la receta va dentro del ítem; sin sub-recetas, sin modificadores, sin ítems con variaciones | Pide todas las recetas cargadas y el PoS integrado | «Salud de recetas» por impacto | En lote, con sugerencia y evidencia, ordenado por venta, con deshacer; «se vende tal cual» y «no gasta producto» en un toque |
| Quién confirma la receta | Se guarda y se publica; no describe aprobación | No lo describe | No lo describe | No relevado | El jefe la confirma en la tablet sin usuario; gerencia publica; versiones con fecha |
| Conversión y rendimiento | Calculadora de densidad y conversiones dentro del detalle del producto; rendimiento por tanda | La unidad tiene que coincidir con la del stock | No relevado | «% de desperdicio» en la ficha del ingrediente | Tres preguntas de cocina, en la fila y con eco; «se aprovecha» aparte de la merma |
| Costo | Último precio de compra | Costo por unidad cargado a mano o al recibir | No relevado | Cargado en la ficha | Promedio de 90 días de la factura electrónica, sin cargar nada, con «de dónde sale» |
| Real contra teórico | Sí, con dos conteos y el mapeo completo; abre las facturas y los ítems vendidos; el teórico llega 2 o 3 días hábiles después | El informe nativo es de costo de ventas; el real contra teórico va por la integración con MarketMan | Sí, por categoría y producto, con registro de merma; una variación negativa suele ser una entrega sin cargar | Diferencias de conteo como un número | Por producto, el mismo día del conteo |
| Decir cuánto cubre el número | No lo describe | No lo describe | No lo describe | No relevado | Dos coberturas a la vista, «parcial», «al menos» y «hasta» |
| Corregir un error sin torcer lo pasado | No lo describe | No lo describe | No lo describe | No relevado | «Corrige un error» contra «cambia desde hoy» |
| Margen de medida del conteo | No lo describe | No lo describe | No lo describe | No relevado | Sí: lo que cae adentro no se marca |
| Camino hasta la causa | Abre compras e ítems vendidos | No lo describe | Seguir el producto desde la entrega hasta la venta | No relevado | Cuatro bloques a un toque y la causa anotada |

Lo de Invu sale del relevamiento del 9-dic que resume la spec madre (§9); no se volvió a verificar acá.

**Fuentes** (documentación del propio fabricante, consultada el 19-dic-2026 en copias guardadas entre octubre y
diciembre):
`support.toasttab.com/en/article/xtraCHEF-Get-Started-With-Actual-vs-Theoretical-Analysis-Reports` ·
`support.toasttab.com/en/article/xtraCHEF-Recipe-Costing` ·
`support.toasttab.com/en/article/xtraCHEF-Recipe-Product-Mix-Mapping` ·
`squareup.com/help/us/es/article/8629-beta-track-ingredient-costs-with-square-recipes` ·
`squareup.com/help/us/en/article/8610` ·
`marketman.com/actual-vs-theoretical-food-cost-report` (página comercial).

## 10. Dónde se aparta de lo ya firmado, o lo precisa

Las filas que dependían de una decisión quedaron decididas el 20-dic (§7). Lo que dice «PR n» se confirma con la firma
de ese PR.

| # | Lo firmado | Lo que propone esta spec | Decisión |
|---|---|---|---|
| 1 | Spec madre §1.3: las líneas en ₡0 (21 %) son pasos de menú, invitaciones y personal, y consumen | Medido: el 99 % de esas unidades es el código que cuenta personas, que no gasta producto. Una cortesía con el plato real sigue gastando con su ficha (D-RI-6); cambia el tamaño (casi nada) y a dónde va (fila 18) | — (dato) |
| 2 | Recetario D4: la base la publica solo el owner | También el contador | D-RC-2 (a) · decidida 20-dic |
| 3 | Recetario D3 y §5: cuenta personal para quien propone; propuestas como versiones en estado «propuesta», con `inv_receta_permisos` | El jefe propone desde la tablet, con la credencial del aparato y su nombre, como en el conteo: no hace falta crearle un usuario. Tabla propia de revisiones (N1) y la casilla de jefe que ya existe (una versión exige un autor con usuario, y el jefe de Cocina no tiene) | PR 3 |
| 4 | Decisión del 18-dic: encuesta de una pregunta por pantalla; las respuestas las pasa el coordinador | La encuesta queda como puente; se revisa la ficha entera y la respuesta es una propuesta que gerencia publica en pantalla | D-RC-1 (a) · decidida 20-dic |
| 5 | 246: «vigente desde» no puede ser pasada; no se despublica | No se cambia la 246. Se agrega el «retiro» (la versión queda en la historia y deja de valer) y dos reglas de lectura: «la primera vale hacia atrás» y «la corrección ocupa el lugar de la versión mala» | D-RC-4 (a) · decidida 20-dic |
| 6 | Spec madre §4.2 y 244: el consumo va entre dos conteos completos aprobados; ancla el área entera | Ancla por producto para el consumo. `inv_stock` no cambia | D-RC-5 (a) · decidida 20-dic |
| 7 | Spec madre §8: la varianza, primero al contador | Igual; y desde la segunda semana, al jefe en cantidades | D-RC-6 (a) · decidida 20-dic |
| 8 | Spec madre §2.3: la conversión «se pide al ligar» | Se puede ligar sin ella: el vínculo queda «falta un dato» y no costea. Sigue sin asumirse «1» | PR 6 |
| 9 | Spec madre §4.1: con varios productos, el teórico se reporta por ingrediente contra la suma del real | Lo mismo, precisado como «grupo de consumo» y comparado en unidades del ingrediente ya limpio; cubre también un producto para dos ingredientes | PR 10 |
| 10 | Recetario D10: preparación sin ficha = sub-receta por completar | Igual; y «se compra hecha» = preparación de una sola línea | PR 4 |
| 11 | Spec madre §4.3: cobertura sobre toda la venta | Cobertura por rubro del área (bebida para Barra, comida para Cocina) para decidir «parcial» | PR 10 |
| 12 | D-RI-8: umbrales con 4 semanas de dato | Igual. Se suma un margen de medida, que no es un umbral de negocio | PR 10 |
| 13 | Nombres «insumo», «artículo» y «No consume» | En pantalla: «ingrediente», «producto» y «No gasta producto». En la base no cambia nada | — |
| 14 | Spec madre §7: conteo primero y recetas en paralelo (D-RI-1) | Igual, y el consumo real sale como pantalla antes que las recetas (PR 2) | D-RC-8 (a) · decidida 20-dic |
| 15 | D-RI-11: «Claude propone en lote y los jefes de barra y cocina confirman en pantalla» | Se cumple en la receta: lo importado es la propuesta y el jefe la confirma ficha por ficha. Los dos vínculos los acepta gerencia (contador, dueño o manager), que es quien ve lo que se compra; al jefe le llega solo lo que él sabe: con qué producto lo hace y cuánto pesa. Por eso «Salud» y «Ligar» son pantallas de gerencia | PR 6 a 8 |
| 16 | Spec madre §7: R6, R7 y R8 con validación física del dueño | Solo las dos pantallas que ve el personal (la tablet del jefe, PR 4 y 11). Las de gerencia las recorre un agente por rol en staging (lección bb, 17-dic) y las juzga el contador con sus cuentas a mano | §5 |
| 17 | D-RI-4 y R5 de la spec madre: las preparaciones contadas se desarman en sus ingredientes (`inv_productos.receta_id`) | La decisión queda igual; se construye después (N7). Hoy casi no se cuentan (1 producto); hasta entonces su fila dice «parcial: hay preparaciones contadas» | Después |
| 18 | D-RI-6 y spec madre §4: lo marcado en ₡0 consume con su ficha y va como un renglón «cortesías» dentro del consumo teórico del área; la comida del personal no tiene registro | Cortesías y comida del personal salen del área: se costean con la receta, no entran en la diferencia ni en el food cost de Barra o de Cocina, y van a tres renglones propios (personal · cortesías comida · cortesías bebida). Se suma un registro en la app para lo que no pasa por el PoS (N9) | D-RC-7 (texto del dueño) · decidida 20-dic · PR 10 y 12 |
| 19 | Esta spec, versión del 19-dic: no toca Finanzas; «Invitaciones o personal» era solo una nota que no cambiaba el número | El P&L recibe tres renglones que salen del costo de ventas sin cambiar el resultado (PR 13, si se elige D-RC-10 (a)); y anotar una cortesía o una comida del personal es un hecho que sí cambia la diferencia | D-RC-7 · D-RC-10 (decidida 20-dic: a) |
| 20 | Spec madre §8 y D-RC-6: el jefe ve lo suyo en la tablet, solo para leer y contestar | El jefe además **anota** en la tablet la comida del personal y las cortesías que no pasan por el PoS (sin ver plata) | D-RC-9 (decidida 20-dic: a) · PR 12 |
| 21 | Entrega G-032, D1 (pedida por G-036): puente insumo ↔ producto por local, con factor y vigencia | Es N4 (`inv_insumo_producto`, mig 298): por local; el «factor» es la conversión explícita (unidades base del ingrediente por 1 unidad base del producto; vacía = misma medida o «falta un dato», **nunca 1**) más el aprovechamiento; vigencia con `vigente_desde` por **juego** de productos (vacío = desde siempre; si un día no había ninguno, vale el primero). **De dónde sale la vigencia de N4:** la pone quien liga, en el lote («desde»); por defecto vacía. Un juego nuevo reemplaza los de fecha igual o posterior; el deshacer los repone. El vínculo guarda las **medidas base** con las que se ligó: si cambia la del ingrediente o la del producto (o el contenido, en un producto por unidad con conversión), vuelve a «falta un dato» hasta religarlo | PR 6 (298) |
| 22 | Entrega G-032, D8 (G-036): sin ajuste manual | Se cumple: ni N3 ni N4 guardan cantidades ni plata para «ajustar» un consumo o un costo. Lo único que se carga a mano es la conversión y cuánto se aprovecha, con quién y cuándo; el costo de referencia sigue saliendo de las compras (o del costo manual de la 208, que ya existía) | PR 6 (298) · PR 9 |
| 23 | Entrega G-032, D9 (G-036): período entre anclas | Igual que D-RC-5 (291): el consumo se mide entre dos conteos anclados; dentro del período, cada día de venta usa el vínculo y la versión que valían ese día (§3.3 puntos 1 y 2, RC-10; `_inv_receta_pos_vigente` e `_inv_insumo_vinculos` de la 298) | PR 10 |
| 24 | Entrega G-039: rendimiento y densidades | Cuánto se aprovecha es **0 < r ≤ 1** (check de la tabla N4). Lo que «rinde más de lo que entra» (arroz de sushi: 220–250 %) va como **preparación con rinde** (X g de arroz crudo rinden Y g cocido), nunca como aprovechamiento. Densidades: la base da el aviso genérico (un litro de menos de 500 g o más de 1 600 g; una unidad de menos de 1 g); las bandas por familia de G-039 afinan el aviso en la pantalla del PR 8, sin bloquear | PR 6 (298) · PR 8 |
| 25 | Caso 27 y §3.2 «ninguna otra función viva se reemplaza» | El gancho de la 229 lo consultaban solo «pasar a otro» y el deshacer de compras en lote; para que también frene **dar de baja** un producto ligado, la 298 reemplaza `inv_producto_activo` (229) con guarda md5: el mismo cuerpo más una consulta al gancho al desactivar. Frena el juego que vale hoy o uno futuro, no el ya reemplazado. Con N4 vacía, igual que hoy | PR 6 (298) |
| 26 | §2.6 y §3.3 punto 5: costo × porciones, «subió» contra hace 30 días, aviso en el Inicio, reusar `_inv_costo_referencia` | Lo que hace la 309 donde la base manda: divide solo si la ficha rinde en porciones (sin rinde = 1; otra unidad = incompleto); una duda del jefe o una línea de Drive sin cargar deja el costo incompleto hasta que el dueño o el contador la cierran; «subió» compara la misma ficha con los costos de entonces; el Inicio queda afuera (lectura pesada); el costo sale de la regla de `inv_costos` con fecha. Detalle: [PASE-309](../pases/PASE-309-recetario-costo-por-plato.md) | PR 9 (309) |

## Anexo · Cómo se midió (solo lectura)

Todas las consultas corrieron contra prod (`yiczgdti…`) dentro de `begin read only; … rollback;` y devolvieron solo
conteos y porcentajes. Tres de ellas, para que un verificador las repita:

**Cuántos códigos hacen cada parte de la venta** (misma regla de la 198: facturas cerradas, día de Costa Rica, familias
de venta; 30 días completos, del 19-nov al 18-dic). Da 228 códigos con venta y 26 · 69 · 131:

```sql
begin read only;
with t as materialized (
  select tk.id from public.pos_ndf_tickets tk
   where tk.local = 'santa-teresa' and tk.estado = 'C'
     and tk.fecha_registra >= (date '2026-11-19'::timestamp at time zone 'America/Costa_Rica')
     and tk.fecha_registra <  (date '2026-12-19'::timestamp at time zone 'America/Costa_Rica')),
v as (
  select nullif(btrim(ln.codigo_producto), '') codigo, sum(floor(coalesce(ln.monto, 0) * 100 + 0.5)) cts
    from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
   where ln.familia is null or ln.familia not in (6, 17, 20)
   group by 1),
p as (
  select row_number() over (order by cts desc, codigo) rn, sum(cts) over () tot,
         sum(cts) over (order by cts desc, codigo) acum
    from v where cts > 0)
select count(*) codigos,
       min(rn) filter (where acum >= 0.50 * tot) n50, min(rn) filter (where acum >= 0.80 * tot) n80,
       min(rn) filter (where acum >= 0.95 * tot) n95
  from p;
rollback;
```

**Cuántas líneas de las fichas no entraron al borrador.** Da 101 fichas, 568 líneas de origen, 464 en el borrador y 94
fichas con dudas:

```sql
begin read only;
select count(*) filter (where not i.referida) fichas,
       sum(jsonb_array_length(i.fuente->'lineas')) filter (where not i.referida) lineas_de_origen,
       (select count(*) from public.inv_receta_lineas) lineas_en_borrador,
       count(*) filter (where not i.referida and jsonb_array_length(i.dudas) > 0) fichas_con_dudas
  from public.inv_receta_importacion i;
rollback;
```

**Cuántos productos tendrían total con ancla por producto** (conteo del 14-dic). Da Barra 117 de 117 y Cocina 87 de 144:

```sql
begin read only;
with lug as (select id, area from public.inv_lugares where location_id = 'santa-teresa' and baja_en is null),
env as (select lugar_id, tipo from public.inv_conteo_envios
         where location_id = 'santa-teresa' and fecha_conteo = date '2026-12-14'
           and estado = 'vigente' and tipo <> 'prueba' and origen = 'app'),
pp as (
  select pl.producto_id, l.area, bool_and(coalesce(e.tipo, '') = 'completo') todos_completos
    from public.inv_producto_lugar pl join lug l on l.id = pl.lugar_id
    left join env e on e.lugar_id = l.id
   where pl.activo group by 1, 2)
select area, count(*) productos, count(*) filter (where todos_completos) con_todos_sus_lugares
  from pp group by 1;
rollback;
```

Las medidas de «qué puede sugerir la app» repiten en SQL la idea de `similitud` (palabras sin acentos, sin medidas ni
plurales, coeficiente de Dice). Es una aproximación para dimensionar: el número fino lo da la pantalla con la función
real.
