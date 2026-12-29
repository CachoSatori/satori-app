# SPEC — Dudas del conteo

> 24-dic-2026 · decidida por el dueño · repo leído en `2596eb4` · prod leída solo con SELECT (ledger 307).
> Cada dato dice si es **medido** (consulta de hoy a prod), **leído** (repo o notas del coordinador) o **supuesto**.
> Copia del repo: nombres de producto genéricos y sin montos. El PR 1 («Avisos antes de cerrar») es la mig 314; lo que se construyó
> distinto está al final, en «Lo que cambió al construir el PR 1».

> **Decidido por el dueño (24-dic, 10:50, pop-up): D1 (a) adelantar, antes del PR 10 · D2 (a) avisa y cierra igual ·
> D3 (a) a mano los primeros 4 conteos · D4 (a) sin botón «Llegó» por ahora.** Decidir no firma la migración.
> Precisión del coordinador: se construye ya en borrador y se estrena desde el 6-ene (el dueño autorizó avanzar el
> 24-dic; reemplaza «nada se construye antes del 6-ene» de §7).

## 0. En una página

- **La idea:** la mayoría de las dudas se pueden calcular **en el momento en que el jefe cierra el conteo**, con lo que la
  base ya tiene. Preguntarlas ahí, en la pantalla «Cerrar conteo» que ya existe, cuando el producto todavía está enfrente
  y se puede recontar, vale más que preguntar dos días después por WhatsApp.
- **Medido (14 → 21-dic, Santa Teresa):** la consulta de hoy devuelve 222 productos, 141 con diferencia. Con las reglas
  de esta spec quedan **21 dudas** (10 de Barra, 11 de Cocina). Las 21 se podían calcular a la hora del cierre. 11 eran
  ciertas según los datos o las notas, 1 se explica sola, 3 son de otra clase y 6 siguen sin respuesta.
- **Lo que queda para después del cierre** es poco: la compra que se carga tarde y lo que gerencia quiera preguntar a mano.
- **Es el PR 11 del recetario, adelantado y sin «lo vendido pide».** Una sola tabla y una sola lista del jefe. Cuando
  salga el PR 10, suma dos clases de duda a lo mismo; no se construye otra pantalla.
- **Tres PRs.** El primero (tablet + tabla) ya resuelve el lunes. Nada escribe en caja, en compras ni en el conteo.

## 1. Base de profundidad

### 1.1 Objetivo final y métrica

Que un número raro del conteo se aclare **el mismo día**, por quien tiene el producto enfrente, y que lo aclarado sea un
hecho (un reconteo, una compra cargada) o quede anotado con su causa.

| Métrica semanal, por local y área | Hoy | Meta a 4 conteos |
|---|---|---|
| Dudas abiertas por conteo, por área | 222 filas para leer a mano (medido) | ≤ 5 que ve el jefe |
| Dudas con respuesta antes del martes 12:00 | 0 de las del 22-dic, a dos días (leído) | ≥ 80 % |
| Respondidas que terminan en un hecho (reconteo o compra cargada) | sin dato | ≥ 50 % |
| Preguntas mal hechas (el jefe demuestra que el dato estaba) | 5 el 22-dic (leído) | 0 |

### 1.2 Causa raíz

1. **Se pregunta tarde y por afuera.** El conteo se cerró el 21 a las 13:56; las preguntas salieron el 22 por WhatsApp.
   Ya no se puede recontar con el producto enfrente y la respuesta no queda en ningún lado (leído).
2. **Se miran dos conteos.** Con cuatro, el raro del vino V (3 · 3 · 22 · 2) es el 22 del día 14, no el 2 (medido).
3. **No hay hora de llegada.** `recibido_en` está vacío en 398 de 398 compras del 11 al 24-dic (medido). La hora de la
   foto es un tope y la de emisión no dice cuándo llegó.
4. **El aviso que ya existe mira el lugar y no el producto.** La banda (×3 o ÷3 contra el mismo lugar) marcó 16 líneas
   el 21-dic y quien contaba confirmó las 16. De los 15 productos marcados, 5 no cambiaron de total (solo se movieron
   de un lugar a otro) y solo 2 tenían un salto de verdad en el total (medido). El 14-dic no marcó nada, porque los conteos
   importados no cuentan como referencia: el 22 del vino V pasó sin aviso (medido).
5. **Un lugar sin número se lee como «no hay».** El 21-dic, en Cocina, 117 de 251 pares producto-lugar quedaron sin
   número; en Barra, 11 de 216 (medido).

### 1.3 El dato real (prod, 14 → 21-dic, Santa Teresa)

| | Medido |
|---|---|
| Productos con número en los dos conteos | 222 (Barra 100 · Cocina 99 · general 22 · sushi 1) |
| Con la regla D-RC-5 (todos sus lugares completos en las dos fechas) | **0**: el 21 Cocina no tuvo ningún lugar completo, y Barra 2 de 5 |
| Comparables para preguntar (regla de §2.1) | 217 |
| Con alguna diferencia | 141 |
| Subieron sin ninguna compra, en crudo | 25 · fuera del margen de medida: **12** |
| Bajaron a menos de un tercio sin compras | **2** |
| Lugar que tenía cantidad el 14 y quedó sin número el 21 | **7** productos (más 30 pares que el 14 estaban en cero) |
| Productos nuevos en el conteo (sin anterior) | 14 |
| Productos con lugar y sin ninguna compra en 60 días | 94 de 343 |
| Facturas electrónicas de esa semana sin ningún movimiento de inventario | 16 de 59 |

**Las 21, una por una.** «Cierta» quiere decir que el dato o las notas del coordinador muestran un problema real.

| Clase | Cuántas | Qué resultó |
|---|---|---|
| Lugar sin número | 7 | 7 ciertas (medido): un sake, una ginebra, un marisco, dos preparaciones, una ensalada y un producto que cambió de nombre |
| Subió sin compra | 12 | 3 ciertas (leído): un destilado, una cerveza y un ron tenían una factura que estaba solo en foto · 1 se explica sola: una salsa tiene una compra del mismo día · 3 no tienen ninguna compra cargada (un recorte, un grano y un sake chico): se hacen en la casa o se compran con otro nombre · 5 sin respuesta (un lácteo, un destilado y tres chicas) |
| Bajó a menos de un tercio | 2 | 1 cierta (leído): el vino V, el 22 del día 14 estaba mal · 1 chica sin respuesta |

Los seis casos de aceptación de la IDEA A-011, contra estas reglas:

| Caso | Resultado |
|---|---|
| Destilado M: citar la factura del 2-dic (6 botellas) | Sale como «subió sin compra» y la cita en «compras de antes» (regla C2) |
| Cerveza I 81 · 93 · 97 · 34 en la Heladera | **No sale** en la primera versión: bajó y no hay con qué decir si es mucho. Llega con el PR 10 |
| Fruta A: factura del 14 a las 22:48, foto 17:35, conteo 21:58 | No es duda: la foto es anterior al conteo y la compra queda dentro del conteo del 14 (regla C1) |
| Mariscos P y U | Sale como «lugar sin número» y como nombre cruzado: P no se compra desde julio y U se compró 13 veces en 60 días (medido) |
| Destilado T subió de 5,5 a 6,5 | Sale, y dice «subió» |
| Pescado G 30 → 20 con 5 vendidos | **No sale** en la primera versión: necesita lo vendido (PR 10) |

### 1.4 Qué haría el mejor del mundo

- Pregunta **en el momento**: el que cuenta todavía está en la cámara.
- Muestra la **serie** y las compras que encontró, y pregunta. Nunca afirma.
- Una respuesta es **un toque** y deja rastro. Calla lo que cabe en el margen y lo que ya se explica solo.
- Cantidades al jefe, colones a gerencia. Lo que nadie contesta queda a la vista, sin inventar una causa.

### 1.5 Qué lo demuestra

- Volver a correr las reglas sobre 14 → 21-dic da las 21 de §1.3 (prueba de regresión con esos datos, anonimizados).
- El lunes 28 a mano y el primer lunes con pantalla: las dos listas se comparan.
- Juez de afuera: el contador elige 10 productos y los rehace a mano.

### 1.6 Qué más toca

- La pantalla «Cerrar conteo» y su guía (6.16, tarea 5 bis). El correo del cierre (`conteo-cierre-email`).
- El plan del recetario: PR 10 («Esperado» antes de aprobar) y PR 11 («el jefe ve lo suyo», N6). Ver §5.
- «Pendientes del jefe» y el #647 (preguntas de gerencia al jefe en la tablet), todavía sin mergear.
- D-RI-2 (quien cuenta no ve referencia): no cambia. El jefe ya ve «la vez pasada» al cerrar (307).
- **No toca:** `cash_movements`, compras, `inv_stock`, `inv_consumo_real`, `_inv_anclas`, las funciones de la 307, sagrados.

## 2. Qué es una duda y qué no

### 2.1 Cuándo se puede comparar un producto

Para **preguntar** alcanza con menos que para **publicar un consumo** (D-RC-5 no cambia y sigue mandando en «Consumo»):

- Tiene número en el conteo nuevo y en el anterior, y el anterior es de hace 21 días o menos.
- Cada lugar donde tenía **cantidad** la vez pasada tiene número ahora. Si no, la duda es «lugar sin número», no del producto.
- Un lugar que estaba en cero y ahora no tiene número no frena la comparación.
- El anterior puede ser un conteo importado, pero solo para Barra. En Cocina los importados no traen todos los lugares:
  contra el del 1-dic salen 11 subidas que no son fiables (medido; que sean falsas es supuesto). Regla: un importado sirve si trae número en todos los lugares
  donde el producto tiene número hoy.

### 2.2 Las clases de duda de la primera versión

| Clase | Regla | Se pregunta |
|---|---|---|
| **Lugar sin número** | El lugar tenía cantidad la vez pasada, ahora no tiene número y nadie marcó «no está acá» | Antes de cerrar |
| **Subió y no entró nada** | quedó > había + entró + margen | Antes de cerrar |
| **Bajó a menos de un tercio y no entró nada** | sin compras en el período, quedó ≤ había ÷ 3 y quedó > 0 | Antes de cerrar |
| **Compra que no aparece** | Se cargó una compra después del cierre, con llegada anterior al conteo, y con ella el producto pasa a «subió» o deja de serlo | Después (PR 3) |
| **A mano** | Gerencia toca «Preguntar al jefe» sobre un producto | Después (PR 2) |

**Margen de medida (supuesto, a ajustar con 4 conteos, D-RI-8):**

| Unidad | Margen |
|---|---|
| Botella, litro, galón, cubeta (se cuentan en cuartos) | 1/8 por cada lugar y conteo donde se leyó; mínimo 0,25 |
| Gramos | 5 % de (había + entró); mínimo 100 g |
| Unidades enteras | 5 % de (había + entró); mínimo 2 (0,5 si son menos de 20) |

Es el mismo margen de §2.7 del recetario, con el mínimo que usó el coordinador en Barra. Con él, las 25 subidas en crudo
quedan en 12 (medido).

### 2.3 Las compras (reglas C)

- **C1 · Hora de llegada:** `recibido_en` → hora de la foto en la Bandeja (es un tope: llegó a esa hora o antes) →
  emisión, «sin confirmar». Se compara con la hora **original** del conteo de cada lugar (el primer envío de la app),
  no con la de una corrección ni con la de la aprobación.
- **C2 · Compras de antes:** se buscan 21 días antes del conteo anterior. No se suman: se citan en la pregunta, y solo si no se sabe cuándo
  llegaron. Con hora cierta, o con una foto de antes de ese conteo, ya estaban: preguntar «¿Llegó después?» sería una pregunta mal hecha (§1.1).
- **C3 · «Sin confirmar» del mismo día del conteo:** no suma. Si con ella el producto deja de ser duda, queda «se
  explica con una compra del mismo día» y va solo a gerencia, sin pregunta al jefe (una salsa).
- **C4 · Compra con foto posterior al cierre del mismo día:** igual que C3. El 21-dic hubo cuatro, con foto entre las
  17:22 y las 17:27 y conteo a las 13:24 (medido).
- **C5 · Compras solo en foto** (sin factura electrónica): la consulta no las ve. Gerencia ve cuántas fotos hubo en el
  período, con enlace a la Bandeja. Emparejarlas por producto queda afuera.

### 2.4 Lo que NO es duda

| Caso | Por qué | Qué pasa |
|---|---|---|
| Primer conteo del producto | No hay con qué comparar | Nada. 14 productos el 21-dic (medido) |
| Bajó y hubo compras o venta normal | Sin lo vendido no se sabe si es mucho | Nada hasta el PR 10 |
| Botella abierta que pasa de un lugar a otro | El total no cambia | Nada: se mira el total del producto, no el lugar |
| Sube y no se compró nunca (o hace más de 60 días) | Se hace en la casa o se compra con otro nombre | Una sola vez, a gerencia: «¿se hace acá o se compra con otro nombre?». No vuelve cada lunes |
| Producto que no va en inventario, dado de baja o unido a otro | No se cuenta | Nada; si tenía una duda abierta, se anula sola |

**Dos precisiones de G-048 (Grok, 24-dic; para comprobar al construir el PR 1).**

- Hoy quien cuenta puede confirmar su propio número raro («Sí, son N») y el cierre del jefe lo muestra como «ya
  confirmado». **Esa confirmación no cierra una duda:** si el producto cae en §2.2, la duda sale igual. La cierra un
  reconteo, una compra o la respuesta del jefe.
- El conteo sigue siendo ciego: quien cuenta no ve el número esperado mientras cuenta. La serie de conteos se muestra
  solo en la tarjeta de la duda, al jefe. La guía de la GAO sobre conteos físicos (GAO-01-763G) lo da como el control
  más fuerte, porque ver el saldo tienta a anotar lo esperado.

### 2.5 Orden y tope

- Orden: por colones de la diferencia, de mayor a menor. Sin costo, al final. **El orden usa plata; la tablet nunca la recibe.**
- El jefe ve **hasta 5 por área** (D-RC-6). Las demás quedan para gerencia. Con las reglas de arriba, el 21-dic eran 10 y 11.
- «Lugar sin número» va siempre primero: es la que se arregla contando.

### 2.6 ¿Avisar antes de cerrar o preguntar después? (medido con el 14 y el 21-dic)

| Aviso antes de cerrar | 21-dic | 14-dic | Veredicto |
|---|---|---|---|
| Lugar sin número con cantidad la vez pasada | 7 productos, las 7 ciertas | 1 | **Sí.** Es el de más valor y se arregla en el momento |
| El mismo, pero la vez pasada estaba en cero | 30 pares | 23 pares | **No como lista.** Un solo renglón: «30 que estaban en cero siguen sin número» |
| Todos los lugares sin número | 128 pares (117 de Cocina) | — | **No:** ya lo dice la pantalla («Quedan N productos sin número») |
| Subió y no entró nada | 12 | Barra: 4 (cerveza I 116 → 130, vino V 3 → 22, otra cerveza, un vino) · el resto: 11, casi todas contra un importado sin todos los lugares | **Sí**, con la regla del importado de §2.1 |
| Bajó a menos de un tercio sin compras | 2 | — | **Sí** |
| Mercadería que quizá no estaba (compra en los 3 días previos) | 16 productos; 8 con menos contado que comprado | 9; 2 | **No.** Los 8 son frescos de alta rotación (fruta, pescado y pollo) o compras con foto 3 horas y media después del cierre. Ninguna de las 21 dudas se evitaba. Se resuelve con C3 y C4, sin preguntar |

**Respuesta:** sí, conviene avisar antes. Las 21 dudas del 21-dic se podían calcular a las 13:56 con lo que había en la
base, y el 22 del vino V se habría frenado el mismo 14. Supuesto: que la factura electrónica ya esté cargada a la hora
del conteo. Cuando no lo está, la duda se cierra sola al entrar la compra (§4).

## 3. Recorridos

### 3.1 El jefe, antes de cerrar (tablet, Satori Conteo)

Entra como hoy: lista de lugares → «Cerrar conteo de Barra (jefe)». La pantalla ya muestra lo que falta y los números
muy distintos. Se suma un bloque, arriba de los botones:

```
┌ Cerrar conteo de Barra · lun 21-dic ──────────────────────────────────────┐
│ 4 de 5 lugares · 205 de 216 productos con número                          │
│                                                                           │
│ PARA MIRAR ANTES DE CERRAR · 5                                            │
│ ┌───────────────────────────────────────────────────────────────────────┐ │
│ │ Sake A · Heladera                                                     │ │
│ │ El lun 14 había 4 acá. Hoy este lugar no tiene número.                │ │
│ │ [ Contarlo ]      [ Hay cero ]      [ No está acá ]                   │ │
│ ├───────────────────────────────────────────────────────────────────────┤ │
│ │ Cerveza B · subió                                                     │ │
│ │ Pasó de 43 a 65 botellas. No encontramos compras entre el lun 14      │ │
│ │ y hoy.   Últimos conteos: 57 · 44 · 43 · hoy 65                       │ │
│ │ [ Contarlo de nuevo ]                      [ Está bien: ¿qué pasó? ]  │ │
│ └───────────────────────────────────────────────────────────────────────┘ │
│ 30 productos que la vez pasada estaban en cero siguen sin número.         │
│                                                                           │
│ [ Cerrar conteo ]        [ Mirar de nuevo ]        [ Volver ]             │
└───────────────────────────────────────────────────────────────────────────┘
```

«Está bien: ¿qué pasó?» abre las respuestas en la misma tarjeta. Si subió: `[ Llegó mercadería ]` `[ El número de antes
estaba mal ]` `[ Es otro producto ]` `[ Se cuenta en otra unidad ]` `[ No sé ]`. Si bajó, las dos primeras son
`[ Se usó o se vendió ]` y `[ Se rompió o se tiró ]`, que pide la cantidad con el teclado de números. «Es otro producto»
abre el buscador de productos del área, el mismo de las preguntas de recetas. La tarjeta de «bajó» muestra la serie
igual: «Últimos conteos: 3 · 3 · 22 · hoy 2».

La tarjeta contestada se pliega: «Cerveza B · Llegó mercadería · Nombre, 13:52 · Cambiar».

**A 390 px** (la misma pantalla, una tarjeta por fila, botones a lo ancho):

```
┌ Cerrar conteo de Barra ────────────────┐
│ lun 21-dic · 205 de 216 con número     │
│ PARA MIRAR ANTES DE CERRAR · 5         │
│ ┌────────────────────────────────────┐ │
│ │ Cerveza B · subió                  │ │
│ │ Pasó de 43 a 65 botellas.          │ │
│ │ No encontramos compras entre el    │ │
│ │ lun 14 y hoy.                      │ │
│ │ Antes: 57 · 44 · 43 · hoy 65       │ │
│ │ [       Contarlo de nuevo        ] │ │
│ │ [    Está bien: ¿qué pasó?       ] │ │
│ └────────────────────────────────────┘ │
│ [           Cerrar conteo            ] │
└────────────────────────────────────────┘
```

**Textos exactos**

| Dónde | Texto |
|---|---|
| Título del bloque | «Para mirar antes de cerrar · N» |
| Lugar sin número | «El ‹día› había ‹cantidad› acá. Hoy este lugar no tiene número.» |
| Subió, sin compras | «Pasó de ‹X› a ‹Y› ‹unidad›. No encontramos compras entre el ‹día A› y hoy.» |
| Subió, con compra de antes sin hora de llegada (C2) | «Pasó de ‹X› a ‹Y›. Hay una compra de ‹N› del ‹día›, anterior al conteo pasado. ¿Llegó después?» |
| Bajó | «Pasó de ‹X› a ‹Y› ‹unidad› y no encontramos compras.» |
| En más de un lugar | «Contado en ‹lugar›: ‹n› · ‹lugar›: ‹n›» y un botón por lugar: «Contarlo de nuevo en ‹lugar›» |
| Lugar con reconteo pedido | «Pidieron contar de nuevo ‹lugar›: contalo entero.» · solo «Contarlo» |
| Serie | «Últimos conteos: a · b · c · hoy d» (hasta 4) |
| Renglón de ceros | «N productos que la vez pasada estaban en cero siguen sin número.» |
| Al cerrar con dudas sin contestar | **Con el PR 1:** «Quedan N sin contestar. Se cierra igual y las ve gerencia. Después de cerrar ya no se contestan acá.» · **desde el PR 2:** «Quedan N sin contestar. Se cierra igual y te quedan en Pendientes del jefe.» · [ Sí, cerrar ] [ Todavía no ] |
| Sin dudas | El bloque no aparece |

Nunca dice «falta», «sobra», «pérdida» ni un nombre de persona. Nunca un colón, un costo ni un proveedor: la compra se
cita por cantidad y día.

**Toques:** contestar con una causa, 2 · «Se rompió o se tiró», 3 más los números · «Es otro producto», 3 más la
búsqueda · recontar, 1 para ir al lugar con el producto ya enfocado · cerrar con todo contestado, ninguno de más.

### 3.2 El jefe, después (tablet y celular)

Lo que quedó sin contestar, y lo que gerencia pregunta a mano, aparece en «Pendientes del jefe (N)» → «Dudas del conteo
(N)», con las mismas tarjetas, sin «Contarlo de nuevo» cuando la fecha ya no admite conteo. Es la misma lista que el
PR 11 del recetario llamaba «lo que más se fue esta semana».

**El correo al jefe (idea y decisión del dueño, 24-dic, 10:53).** La duda se resuelve primero en la tablet, al tocar
«Cerrar conteo»: recontar actualiza la lista en el momento. Si al cerrar quedan dudas sin contestar, sale **un** correo:

- A cada jefe lo de su área: Barra a Barra, Cocina a Cocina. Si no quedó ninguna sin contestar, no sale.
- Trae producto, qué pasó («pasó de 43 a 65; no encontramos compras») y dónde contarlo. Nunca plata, costo ni proveedor.
- **Se contesta en la tablet del área**, en «Pendientes del jefe». El correo no lleva botón para contestar ni enlace
  privado (decisión del dueño): es un aviso, no otra puerta de entrada.
- Dice hasta cuándo se puede recontar. Pasado ese momento solo se contesta qué pasó, porque un conteo hecho después de
  vender ya no es el de esa noche.
- Uno solo por cierre: si el conteo se reabre y se vuelve a cerrar, sale otro solo si las dudas cambiaron.
- La dirección sale de los datos del jefe en la base, nunca del repo ni de la llamada. Sin dirección no sale, el cierre
  sigue igual y gerencia lo ve.
- Si el correo falla, no frena el cierre ni el correo al contador.
- El cruce con **ventas** («lo vendido pide») se suma con el PR 10; hasta entonces el correo compara conteos y compras.

### 3.3 Gerencia y el contador (computadora y celular)

Inventario → «🗂 Ver conteos» → pestaña **«Dudas»**, al lado de «Conteos», «Stock» y «Consumo». En el Inicio, un
renglón: «📦 Dudas del conteo · 3 sin contestar».

```
┌ Ver conteos · [ Conteos ] [ Stock ] [ Consumo ] [ Dudas 9 ] ──────────── [ Barra ] [ Cocina ] ┐
│ Barra · conteo del lun 21-dic contra el lun 14-dic          Sin contestar 2 · Para resolver 4 │
├───────────────────────────────────────────────────────────────────────────────────────────────┤
│ Cerveza B · subió · de 43 a 65 botellas                                          ₡ ‹monto›    │
│   Conteos: 57 · 44 · 43 · 65    Compras del período: ninguna                                  │
│   Compras de antes: ninguna · Fotos en la Bandeja del 14 al 21: 12  [ Ver ]                   │
│   Jefe: «Llegó mercadería» · lun 21, 13:52                                                    │
│   [ Buscar la compra ]  [ Anotar y cerrar ]  [ No es duda ]                                   │
├───────────────────────────────────────────────────────────────────────────────────────────────┤
│ Vino C · bajó · de 22 a 2 botellas                                               ₡ ‹monto›    │
│   Conteos: 3 · 3 · 22 · 2       Compras del período: ninguna                                  │
│   Jefe: «El número de antes estaba mal» · lun 21, 13:54                                       │
│   [ Anotar y cerrar ]  [ Preguntar de nuevo ]                                                 │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
[ + Preguntar por otro producto ]
```

A 390 px: una tarjeta por duda, las mismas líneas apiladas, los botones a lo ancho. Sin tabla.

- **Buscar la compra** (1 toque): abre las compras del producto en esas fechas, pantalla que ya existe. No carga nada.
- **Pedir reconteo** (2): el de hoy, con el motivo ya escrito. Solo mientras se pueda contar.
- **Preguntar de nuevo** (1) · **Preguntar por otro producto** (3): manda la duda a «Pendientes del jefe».
- **Anotar y cerrar** (2): guarda la causa y la nota. · **No es duda** (2): la saca, con motivo corto; afina las reglas.

### 3.4 Si nadie contesta

- El cierre **no se frena** (recomendada; es la decisión D2).
- El correo al contador sale igual, con el bloque «Dudas: 5 · contestadas 3 · sin contestar 2», en cantidades. Lo abierto
  queda en «Pendientes del jefe» y en el renglón del Inicio de gerencia.
- Cuando se cierra el conteo siguiente, las que siguen abiertas pasan a «sin respuesta». No se borran, no se inventa una
  causa y cuentan en la métrica. Gerencia las puede preguntar de nuevo. Sin WhatsApp ni recordatorios: solo el correo del cierre (§3.2).

## 4. Qué hace cada respuesta, y qué NO hace

| Respuesta | Qué hace | Qué NO hace |
|---|---|---|
| Contarlo · Contarlo de nuevo | Abre el lugar. Al guardar entra un envío normal y la duda se recalcula; si cierra, queda «se recontó: de 65 a 45» | No cambia ningún número por su cuenta |
| Hay cero · No está acá | Carga el cero en ese lugar como una línea más del conteo, a nombre del jefe · lo de la 302, tal cual | No toca otros lugares |
| Llegó mercadería · Faltaba una compra | La duda pasa a gerencia como «buscar la compra». Cuando la compra entra con llegada anterior al conteo, se recalcula y se cierra sola: «explicada por la compra del ‹día›» | No crea la compra, no cambia fechas, no escribe en `cash_movements` |
| El número de antes estaba mal | Deja la marca en el conteo anterior de ese producto. Gerencia la ve en «Dudas» y, desde el PR 2, en la fila de «Consumo» | No cambia el conteo anterior: es una observación y queda como fue |
| El conteo de hoy está mal (solo gerencia) | «Pedir reconteo» si la fecha lo admite; si no, nota para el próximo conteo | No corrige el número |
| Se usó o se vendió | Nota. Cierra la duda | No calcula consumo |
| Se rompió o se tiró | Nota con cantidad | No crea un movimiento de merma (es otra spec) |
| Se cuenta en otra unidad | Va a gerencia como «revisar unidad o contenido», con enlace al producto | No cambia la unidad, el contenido ni un factor |
| Es otro producto | El jefe elige cuál. Va a gerencia como sugerencia para «Pasar a otro» o unir | No vincula ni une nada solo |
| No sé | Queda abierta para gerencia; cuenta como contestada «no sé» | — |

Regla general, la misma del recetario: **un número solo cambia cuando cambia un hecho** (un conteo, una compra), nunca
por una nota.

## 5. Cuándo aparecen, y cómo se lleva con los PR 10 y 11

```
contar ──► «Cerrar conteo» ──► PARA MIRAR ANTES DE CERRAR ──► cierra el jefe ──► correo al contador
                                 (recontar o contestar)          │                 (con el bloque de dudas)
                                                                 ▼
                             se carga una compra tarde ──► la duda se cierra sola o nace «compra que no aparece»
                             gerencia: pestaña «Dudas» ──► resuelve o pregunta ──► «Pendientes del jefe»
```

- **Antes del cierre:** las tres clases de §2.2. Se calculan al abrir «Cerrar conteo» y cada vez que se toca «Mirar de nuevo».
- **En el cierre:** las dudas y sus respuestas se guardan con el cierre. Si el conteo se reabre o llega un envío tardío
  (la 307 reabre sola), se recalculan: la que no cambió de número conserva su respuesta; la que cambió vuelve a
  preguntarse y la respuesta vieja queda en la historia.
- **Después:** solo lo que nace después (compra tardía, pregunta a mano) y lo que quedó sin contestar.

**Contra el plan del recetario**

| Pieza del recetario | Qué pasa con esta spec |
|---|---|
| PR 11 · `inv_consumo_jefe` y la lista «lo que más se fue» | **Es esto.** La lista del jefe es «Dudas del conteo». Se construye una sola vez |
| PR 11 · N6 `inv_consumo_notas` («miré esta diferencia y fue por…») | **Es `inv_conteo_dudas`** (§6): la duda y su causa en una fila. N6 no se crea |
| PR 11 · «¿Qué pasó?» de gerencia (§2.7) | Las mismas causas. «La ficha lleva más» e «Invitaciones o personal» se suman cuando haya fichas y PR 12 |
| PR 10 · «Esperado» antes de aprobar | Es el mismo bloque de antes de cerrar, con «lo vendido pide». El PR 10 agrega las clases «de más» y «de menos» y esa línea a la tarjeta |
| PR 10 · margen de medida | El mismo, definido una sola vez en la función de cálculo |
| D-RC-6 (el jefe ve hasta 5, en cantidades, desde la segunda semana) | Se respeta para las dudas de **después**. Los avisos de antes de cerrar son higiene del conteo, como la banda que ya ve |

**Recomendación: sí, que esto sea el PR 11 adelantado**, antes del 10. No depende de fichas ni de vínculos, y las dos
pantallas del jefe quedan hechas cuando llegue «debió gastarse». El orden del plan (D-RC-8) cambia: es la decisión D1.

## 6. Modelo, permisos y reúso

### 6.1 Una tabla nueva (lleva firma)

`inv_conteo_dudas` · una fila es «en este conteo, este producto dio para preguntar, y esto se contestó». RLS prendida,
sin escritura directa, **sin ninguna columna de plata ni de proveedor**.

| Columna | Qué es |
|---|---|
| `id` | Lo fija la base a partir de local, área, fecha del conteo, producto, lugar y clase: recalcular no duplica |
| `location_id` · `area` · `fecha_a` · `fecha_b` · `producto_id` · `lugar_id` (solo en «lugar sin número») | De qué conteo contra cuál, y sobre qué |
| `clase` | lugar sin número · subió · bajó · compra que no aparece · a mano (y, con el PR 10, de más · de menos) |
| `datos` | La foto en cantidades: serie de hasta 4, había, entró, quedó, compras citadas (cantidad, día, cómo se supo la hora). Con su huella, para saber si cambió |
| `origen` · `estado` | cierre · gerencia · sistema — abierta · contestada · resuelta · sin respuesta · anulada |
| `causa` · `cantidad` · `otro_producto_id` · `nota` | La respuesta (lista cerrada de §4) |
| quién y cuándo contestó (empleado, aparato o perfil) | Como en `inv_insumo_preguntas` |
| `resuelta_como` · quién y cuándo · `cierre_id` | reconteo · compra cargada · anotada · no es duda; y con qué cierre se guardó |

La historia de respuestas cambiadas se guarda (tabla de solo inserción o columna; lo decide quien construye). La vuelta
atrás no borra respuestas de personas (regla de la 229).

### 6.2 Funciones

| Función | Qué hace | Quién | Escribe |
|---|---|---|---|
| `_inv_dudas_calcular(local, área, fecha)` | Las candidatas con las reglas de §2. Única definición del margen y de las reglas C | Interna | No |
| `inv_aparato_dudas(credencial, área, empleado, fecha)` | Hasta 5 del área, en cantidades. Lista blanca de claves | Jefe vigente del área, por aparato o con sesión | Guarda las candidatas (idempotente) |
| `inv_aparato_duda_responder(credencial, área, empleado, id, causa, …)` | Guarda la respuesta. Repetida igual: «ya estaba». Distinta: queda la nueva y la vieja en la historia | Ídem | Sí |
| `inv_conteo_dudas(local, área, fecha)` | Todas, con la respuesta y el orden por colones | Dueño, contador, manager de ese local | No |
| `inv_conteo_duda_resolver` · `inv_conteo_duda_preguntar` | Resuelve con causa · manda una al jefe | Ídem | Sí |

Número de migración: la 314 es la próxima libre (leído). No se reemplaza ninguna función viva.

### 6.3 Lo que se reúsa (leído en el repo)

| Pieza | Dónde | Para qué |
|---|---|---|
| `_recetario_jefe` y el patrón de `inv_insumo_preguntas_jefe` / `_responder` | mig 292 y 298 | Validar al jefe por aparato o por sesión; pregunta y respuesta idempotentes |
| `_inv_productos_del_area` | mig 298 | El buscador de «Es otro producto» |
| `_inv_cierre_resumen`, `inv_aparato_cierre_ver`, `inv_aparato_cierre_cerrar` | mig 307 | No se tocan. El bloque nuevo se pide aparte y se dibuja en la misma pantalla |
| `inv_conteo_no_esta` (302) · `inv_conteo_pedir_reconteo` (307) · `_inv_conteo_gerencia` · `_inv_hoy_cr` | migraciones | «No está acá» · «Pedir reconteo» · permiso de gerencia por local · fecha de Costa Rica |
| `CerrarConteo.tsx`, `cierreLogica.ts`, `PendientesJefe.tsx`, `CierreGerencia.tsx`, `InvRevisionConteos.tsx`, `colaConteo.ts`; `invCierre.ts` | `src/modules/inventario/conteo/` y `src/shared/api/` | Las pantallas donde entra cada bloque, las llamadas del aparato y la cola sin señal |
| `conteo-cierre-email/correo.ts` | Edge | El bloque de dudas del correo, armado desde la foto del cierre |
| La consulta `dudas-conteo.sql` | Coordinador | La serie, la hora de llegada y el costo: es la base de `_inv_dudas_calcular` |

La banda por lugar (`_inv_banda`, ×3 o ÷3) **queda como está** en la primera versión. Si con cuatro conteos el bloque
nuevo la hace redundante, se propone apagarla en otra spec.

### 6.4 Permisos

| | Quien cuenta | Jefe del área | Manager (su local) | Contador | Dueño |
|---|---|---|---|---|---|
| Ver avisos antes de cerrar | No (D-RI-2) | Sí, su área, en cantidades | Sí | Sí | Sí |
| Contestar | No | Sí, su área | Sí | Sí | Sí |
| Ver colones y el orden por plata | **Nunca** | **Nunca** | Sí | Sí | Sí |
| Resolver, preguntar, «no es duda» | No | No | Sí | Sí | Sí |
| Pedir reconteo · reabrir | No | No | Sí (307) | Sí (307) | Sí (307) |

Multi-local: todo lleva `location_id` y ninguna función tiene un local por defecto. Sin local asignado, ninguno. Los
permisos se prueban con un usuario real de cada rol o su JWT (regla 4 de ESTADO).

### 6.5 Casos borde

| Caso | Qué pasa |
|---|---|
| Área sin jefe marcado | No hay bloque en la tablet. Las dudas van solo a gerencia |
| Producto en dos áreas (mig 304) | «Lugar sin número» va al área del lugar. Las de total van solo a gerencia, que elige a quién preguntar |
| Reconteo después de contestar | Se recalcula. Si la duda desaparece: «se recontó». Si sigue, la respuesta queda |
| Envío tardío de otra tablet | La 307 reabre el cierre; las dudas se recalculan con la regla de §5 |
| El conteo anterior es importado | Vale solo con la regla de §2.1 |
| Producto unido o dado de baja con una duda abierta | Se anula sola, con motivo |
| Nosara | Sin conteo en la app todavía. Nada del diseño usa un local fijo |

### 6.6 Sin señal

- El bloque necesita señal para calcularse, igual que cerrar. Sin señal: «Sin señal: todavía no se pueden ver los avisos. Lo contado está guardado.»
- Una respuesta dada sin señal queda en el aparato y sale sola (la cola del conteo). La tarjeta dice «guardada acá, falta mandar».
- Se puede cerrar con respuestas en cola: salen después y se pegan al mismo cierre. Reintentar no duplica.

## 7. Plan en tres PRs

| PR | Qué entra | Valor apenas sale | Firma | Validación física |
|---|---|---|---|---|
| **1 · Avisos antes de cerrar** | Mig 314: `inv_conteo_dudas`, `_inv_dudas_calcular`, las dos funciones del aparato. El bloque en «Cerrar conteo», con recontar y contestar. En «Ver conteos», una lista de solo lectura de las dudas y sus respuestas. Guía 6.16 | El lunes, el jefe ve hasta 5 dudas con el producto enfrente; gerencia lee las respuestas sin WhatsApp | 🖊️ Sí (tabla, y amplía lo que lee y escribe la tablet) | 👁️ Sí: el dueño con la tablet de Barra |
| **2 · Gerencia resuelve** | Pestaña «Dudas» con colones, serie y compras; resolver, preguntar, «no es duda», pedir reconteo; «Dudas del conteo» dentro de «Pendientes del jefe»; el bloque en el correo del contador; **el correo al jefe con lo que quedó sin contestar (§3.2)**; renglón en el Inicio | Cierra el circuito: toda duda termina en un hecho o en una causa anotada | 🖊️ Sí (funciones que escriben; cambia una Edge) | No (gerencia). El correo lo juzga el contador |
| **3 · Lo que llega tarde** | La duda se cierra sola o nace cuando se carga una compra tarde; «compras de antes» citadas; la pregunta única «¿se hace acá o se compra con otro nombre?»; fotos del período | Se dejan de hacer preguntas que una factura ya contesta | 🖊️ Sí (recalcula al entrar una compra, sin tocar la compra) | No |

**Primera versión, lo más chica posible:** el PR 1 solo. Tres clases de duda, cinco por área, una tabla.

| PR | Criterio de aceptación | Prueba que muerde |
|---|---|---|
| 1 | Con los datos del 14 y 21-dic anonimizados salen las 21 de §1.3 y ninguna otra. La respuesta del aparato no trae plata, costo ni proveedor (lista blanca probada con la credencial real). Máximo 5 por área. Contestar son 2 toques. Recontar hace desaparecer la duda que cerraba. Sin señal no se pierde una respuesta | Sacar el margen → salen 25 subidas en vez de 12 → cae · mirar el lugar en vez del total → una botella que cambió de lugar da duda → cae · sumar una compra «sin confirmar» del día del conteo → cae · aceptar un importado sin todos los lugares → cae · devolver un colón o un proveedor al aparato → cae · un producto de la otra área → cae · que una nota cambie un número → cae |
| 2 | Las mismas dudas que vio el jefe, más las que no entraron en el tope. Resolver dos veces deja una resolución. El correo sale igual en un reintento | Manager de otro local → 42501 · el JWT de cocina o de un salonero recibe algo → cae · el correo con un monto → cae · el correo de Barra con un producto de Cocina → cae · que salga sin dudas abiertas → cae · que su falla frene el cierre → cae · pedir reconteo fuera de fecha → rechazo |
| 3 | Cargar la compra que faltaba cierra la duda sin que nadie toque nada. Una compra con foto posterior al conteo no la cierra | Que una compra posterior al conteo cierre la duda → cae · que el recálculo toque la compra o `cash_movements` → cae · que la pregunta única vuelva la semana siguiente → cae |

Staging: las pantallas las recorre un agente por rol. Al dueño se le piden las firmas y una validación con la tablet.
Se construye ya en borrador; se estrena desde el 6-ene (dueño, 24-dic). El lunes 28 se corre la consulta a mano con las reglas de §2.

## 8. Contra el mercado

Según la documentación de cada fabricante (no es evidencia independiente). «No lo describe» quiere decir que la página
consultada no lo menciona: puede existir.

| | Restaurant365 | Toast (xtraCHEF) | Backbar | Satori (esta spec) |
|---|---|---|---|---|
| Cuándo mira las diferencias | Durante el conteo, antes de completarlo; se puede exigir la revisión para poder completarlo | Después: «Fluctuation» entre inventario inicial y final | Después, en un informe | Antes de cerrar, y después solo lo que nace después |
| Contra qué compara | El conteo anterior, con compras, traslados, merma y uso; y el teórico si la categoría tiene umbral | Inicial contra final; real contra teórico en otro informe | Uso contra ventas | El anterior y la serie de 4, con compras y su hora de llegada |
| Qué se puede hacer con una fila marcada | Marcarla como revisada y abrir las transacciones del ítem | No lo describe | No lo describe; lista causas comunes para investigar a mano | Recontar o contestar con una causa, en la fila |
| Causa anotada | No lo describe | No lo describe | No lo describe | Sí, lista cerrada, con quién y cuándo |
| Umbral | Por categoría, lo fija el usuario | No lo describe | Sin número: «cada uno aprende su rango» | Margen de medida por unidad; el de negocio, después |
| Quién lo ve | Quien tiene el permiso de la pestaña de variación | — | Plan pago: informe completo; plan básico: 5 por categoría | El jefe, hasta 5 y sin plata; gerencia, todo |

Fuentes (24-dic-2026): `https://docs.restaurant365.com/docs/inventory-count-variances` ·
`https://support.toasttab.com/en/article/xtraCHEF-Inventory-Counts` (copia del 25-oct) · `https://www.getbackbar.com/support/inventory-variance-report`.

## 9. Riesgos y qué NO hace

- **«No sé» en todo, o confirmar sin mirar** (pasó con la banda: 16 de 16): la tarjeta muestra la serie y pide una
  causa, no un «sí»; «Contarlo de nuevo» va primero; métrica de «no sé» por área; tope de 5.
- **Reglas flojas con poco historial, o factura sin cargar al cerrar:** margen y tope se revisan con 4 conteos; «No es
  duda» alimenta el ajuste; la duda se cierra sola cuando entra la compra (PR 3).
- **Que se lea como acusación:** los textos de §3.1; por producto; sin nombres ni plata.

No hace: no corrige conteos, no carga ni mueve compras, no escribe en caja, no crea merma, no une productos, no calcula
«debió gastarse», no manda WhatsApp, no cambia la banda ni las funciones de la 307.

## 10. Decisiones para el dueño

| # | Decisión | Opciones (recomendada primero) | ¿Firma? |
|---|---|---|---|
| **D1** | ¿Esto se construye como el PR 11 del recetario, adelantado? | **(a)** Sí: sale antes del PR 10, con una sola tabla y una sola lista del jefe; el 10 después le suma «lo vendido pide» · (b) Esperar al PR 10 y hacerlo todo junto · (c) Hacerlo aparte del recetario | Sí: cambia el orden firmado en D-RC-8 |
| **D2** | ¿Se puede cerrar el conteo con dudas sin contestar? | **(a)** Sí: avisa una vez, cierra, y quedan en «Pendientes del jefe» · (b) No deja cerrar hasta contestar todas (vale «No sé») · (c) No deja cerrar solo si hay un «lugar sin número» | Sí: lo ve el personal (va con la firma del PR 1 y la validación en la tablet) |
| **D3** | Las dudas que nacen después del cierre, ¿cuándo le llegan al jefe? | **(a)** Los primeros 4 conteos, solo cuando gerencia toca «Preguntar»; después, solas · (b) Solas desde el primer día · (c) Siempre a mano | Sí: precisa D-RC-6 |
| **D4** | La hora en que llega la mercadería (hoy vacía en todas las compras) | **(a)** Por ahora nada nuevo: se usa la hora de la foto como tope y se pregunta; se anota en cola un botón «Llegó» al recibir · (b) Sumar ya el botón «Llegó» en la Bandeja, como PR aparte · (c) Dejarlo así para siempre | No para (a) y (c); sí para (b): pantalla nueva del personal |

## Anexo · Cómo se midió y qué no se pudo verificar

- Prod, solo SELECT, 24-dic, local `santa-teresa`, conteos del 14 y 21-dic, compras del 23-nov al 24-dic. Base: la
  consulta `dudas-conteo.sql`, más los productos que están en un solo conteo y la marca de banda. Script local, fuera del repo.
- «Cierta» y «sin respuesta» salen de las notas del coordinador del 22-dic (leído) y del propio dato (medido).
- **Sin verificar:** «lo vendido» (fichas de Barra en borrador; La cerveza I y el pescado G quedan para el PR 10; el cruce de 53
  productos es del coordinador) · las compras solo en foto no se emparejaron por producto: las tres subidas «ciertas»
  se toman de las notas · si la factura electrónica ya está cargada a la hora del conteo (supuesto de §2.6) · el margen
  de §2.2, con un solo par de conteos hechos en la app · el #647 y los PR en vuelo no están en `main` y no se leyeron ·
  de Restaurant365 se abrió una sola página y de Toast una copia de octubre.

## Lo que cambió al construir el PR 1 (mig 314)

- **Conteo anterior:** el último del área, de 21 días o menos. Además de la regla del importado, un lugar que ya era del producto y la vez pasada
  quedó **sin número** frena la comparación del total: ese blanco no es un cero. Las 21 de §1.3 no cambian.
- **Producto que sacaron de un lugar:** es «lugar sin número» solo si lo que había ahí no apareció en otro lado (si apareció, cambió de lugar: §2.4).
  Como ya no está en la lista de ese lugar, no se puede contar ahí: la tarjeta pregunta «¿Qué pasó?» (No está acá · El número de antes estaba mal ·
  Es otro producto · No sé).
- **Solo a gerencia, ya en el PR 1:** lo que se explica con una compra del mismo día (C3, C4), lo que se cuenta en las dos áreas (§6.5) y lo que
  **nunca** se compró. Lo que se compró hace más de 60 días sí le sale al jefe: si no, el 22 del vino V del 14-dic no se habría visto (§2.6).
- **Hasta 5 a la vez:** al recontar una, entra la siguiente; la contestada guarda su lugar. Las que no llegaron a salir se marcan así para gerencia.
- **«Compras de antes» (C2):** el texto de §3.1 ya cita la última; el resto de C2 queda en el PR 3.
- **Tabla:** sin `cierre_id` (el cierre es el de su local, área y fecha), sin `origen` ni las clases, estados y columnas del PR 2 y 3 (`nota`,
  quién resolvió). «Sin respuesta» se calcula al leer. La historia es una columna. Se suman `para`, `puesto`, `huella` y `vista_en`.
- **Solo por aparato:** el cierre de la 307 no tiene pantalla con sesión, así que las dos funciones del jefe tampoco la aceptan.
- **Renglón de ceros:** cuenta productos que siguen en ese lugar. Los 30 de §2.6 eran pares de las dos áreas, con los ya sacados.
- **Al cerrar con dudas abiertas (24-dic, antes de estrenar):** «te quedan en Pendientes del jefe» no es cierto hasta que salga el PR 2. El PR 1 dice «…
  las ve gerencia. Después de cerrar ya no se contestan acá.» **El PR 2 devuelve el texto de §3.1** (`textoSinContestar` y su prueba).
- **«Contarlo de nuevo» dice a qué lugar va.** Si el producto está en varios, la tarjeta muestra cuánto se contó en cada uno y hay un botón por lugar:
  si no, alguien apurado teclea el total en uno solo. Un lugar que ya no se puede contar sale en el reparto, sin botón.
- **Con un reconteo pedido por gerencia, solo «Contarlo».** «Hay cero» o «No está acá» darían el reconteo por hecho de un toque, y los números viejos
  volverían a valer. Al entrar desde la tarjeta, ese lugar pide también lo que falta.
- **La marca «está bien» de un número muy distinto (307) se conserva** al recalcular, al ir a contar otra cosa y al volver, mientras el número sea el
  mismo. Se borra al cerrar y al tocar «Cambiar» en quién cuenta.
- **Una respuesta que llega cuando la duda ya cambió** (se recontó, se resolvió o pasó a gerencia) va a la historia y gerencia la lee en la misma tarjeta.
  Si la base no la acepta, la tablet lo dice en «Lugares», con el producto y el motivo.
