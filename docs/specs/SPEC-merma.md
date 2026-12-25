# SPEC — Merma en pocos toques, en la tablet del área

> 24-dic-2026 · borrador para el dueño · no es código · repo leído en `2596eb4` · prod leída solo con SELECT, dentro de
> `begin read only … rollback` (ledger 307). Cada dato dice si es **medido** (consulta de hoy a prod), **leído** (repo)
> o **supuesto**. Ejemplos ficticios; sin nombres, proveedores ni montos. El número de migración lo asigna el coordinador.

> Copia del repo. El PR 1 es la mig 316; lo que se construyó distinto está al final, en «Lo que cambió al construir el PR 1».

> **Decidido por el dueño (24-dic, pop-up): D-M1 (a) cualquiera del área con su nombre · D-M2 (a) lo dicho después queda
> como nota y no resta · D-M3 (a) se anota y espera la receta · D-M4 (a) dentro del costo del área, con su renglón.**
> Decidir no firma la migración.

## 0. En una página

- **La idea:** un botón «Anotar merma» en el inicio de Satori Conteo. Producto, número y un motivo: **4 toques más el
  número** la primera, 2 más el número las siguientes. Anota cualquiera del área con su nombre; el jefe mira y anula.
- **Hoy no existe (medido):** en prod nunca se anotó una merma. El libro viejo tiene 74 movimientos, todos compras, el
  último del 18-ago. El libro nuevo solo tiene compras y notas de crédito.
- **La regla que evita contarla dos veces:** la merma **no cambia ningún conteo ni «se gastó»**: el conteo ya no vio lo
  que se tiró. Es un renglón que **explica** una parte de lo gastado:
  *sin explicar = se gastó − lo que pide lo vendido − cortesías y personal − merma anotada*.
- **Solo resta la merma anotada antes del conteo.** Lo que se dice después de ver el número («Se rompió o se tiró», en
  las dudas) sigue siendo una nota: se muestra al lado y no resta. Así no sirve para tapar un faltante.
- **Tabla propia `inv_mermas`**, no un tipo nuevo en `inv_movimientos` (§5.1). Sin plata. Nada escribe `cash_movements`,
  `inv_movimientos` ni un conteo; no se toca ningún sagrado. **Cuatro PRs;** el primero ya sirve solo.
- **Qué va a ver cada uno.** El personal de Barra y de Cocina: un botón nuevo en la tablet; elige su nombre, el producto,
  el número y por qué; nunca ve plata. El jefe: lo mismo, más «Anotado hoy» de su área y «Anular». Dueño, contador y
  manager: la pestaña «Merma» en «Ver conteos», por producto y motivo, con colones y las señales de §6.

## 1. Base de profundidad

**Objetivo final.** Saber qué se tira y por qué, el mismo día, para comprar y guardar mejor; y que lo que quede sin
explicar en el conteo sea el problema de verdad. **Métrica semanal, por local y área** (hoy no hay registro; metas a 4
conteos): días con venta y al menos una merma anotada, ≥ 5 de 7 en Cocina y ≥ 3 de 7 en Barra · merma anotada el día
en que pasó y no el día del conteo, ≥ 70 % · anotaciones con motivo «Otro», ≤ 15 %.

**Causa raíz (leído en el código).** (1) La única pantalla que **anota** merma es «📦 Movimientos»
(`InvMovimientos.tsx:21`), en pausa (`pantallasPausa.ts:18-20`): escribe `inventory_movements`, cerrado salvo owner
(232:67-68), sobre el catálogo viejo, sin `location_id`, y en esa misma pantalla una compra escribe en Caja (`:93`). No
se reactiva. (2) `inv_movimientos` acepta solo `compra` y `nc` (208:206). (3) Satori Conteo no tiene dónde anotarla: lo
que se tira aparece una semana después como diferencia, sin causa. (4) El recorte de limpieza vive en el vínculo
ingrediente → producto (`rendimiento`, 298:159): no es merma.

| El dato real (prod, Santa Teresa, 24-dic) | Medido |
|---|---|
| Mermas anotadas en la app, en toda su historia | **0** (libro viejo: 74 filas, todas compra, del 5-jun al 18-ago) |
| Fichas de plato y de preparación | 173 activas, **0 publicadas**. Reventa: 26, las 26 publicadas |
| Productos con lugar de conteo | Barra 119 (87 por botella, 19 por unidad, 8 en gramos) · Cocina 224 (97 por unidad, 96 en gramos, 9 galón, 7 paquete, 6 litro, 5 botella, 4 cubeta). Por unidad y sin el contenido cargado: Cocina 66 de 97, Barra 3 de 19 |
| Vínculos ingrediente → producto con rendimiento menor que 1 · aparatos habilitados · jefes marcados | **2 de 168** · 5 aparatos (2 de Barra, 1 de Cocina, 2 de las dos) · 1 jefe por área |
| Hora en que se enviaron los conteos | 21-dic: Barra 13:17 a 13:56, Cocina 13:19 a 13:24 · 14-dic: Cocina desde las 21:53. No a la apertura, como pide D-G22-2 |
| Un mismo producto en varios lugares (Barra, 21-dic) | 95 de 110; entre el primer lugar y el último, hasta 39 minutos |

**Qué lo demuestra.** El ejemplo de §4 da lo mismo a mano y en la prueba; `inv_stock` e `inv_consumo_real` devuelven
lo mismo antes y después de anotar mermas; el contador rehace 10 productos de una semana. **Qué más toca.** El inicio
de Satori Conteo y la guía 6.16 · «Ver conteos» · la spec de Dudas (solo en el PR 4) · los PR 10 y 12 del recetario.
**No toca:** caja, compras, `inv_movimientos`, `inv_stock`, `inv_consumo_real`, `_inv_anclas` ni las funciones de la 307.

## 2. Recorrido

### 2.1 En la tablet (Satori Conteo, sin usuario)

En el inicio, arriba de «Pendientes del jefe»: **[ Anotar merma ]**, siempre a la vista, no solo el día del conteo.
Primero pregunta «¿Quién anota?» (los mismos nombres del conteo). Después, una sola pantalla:

```
┌ Merma · Cocina · hoy, mié 9-dic ──────────────────────────── Anota: Nombre A.  [ cambiar ] ┐
│ ¿QUÉ SE TIRÓ?   [ Buscar…                ] │ Pescado A · se cuenta en gramos               │
│ Lo de siempre                              │  ┌──────────────┐                             │
│ [ Pescado A ] [ Aguacate ] [ Arroz ]       │  │     800 g    │   [ g ]  [ kg ]             │
│ [ Salsa B ]   [ Camarón C ] [ Limón ]      │  └──────────────┘                             │
│ Por lugar                                  │    1    2    3                                │
│ [ Cámara 1 ] [ Cámara 2 ] [ Seco ] [ … ]   │    4    5    6                                │
│                                            │    7    8    9                                │
│                                            │    ,    0    ⌫                                │
│                                            │ ¿POR QUÉ?  Tocá uno y queda anotada.          │
│                                            │ [ Se venció o se puso feo ]                   │
│                                            │ [ Se cayó o se rompió ]        [ Otro… ]      │
├────────────────────────────────────────────┴───────────────────────────────────────────────┤
│ ANOTADO HOY · 2    Aguacate · 3 ud · se venció o se puso feo · 10:12           [ Anular ]  │
│                    Salsa B · ½ galón · se cayó o se rompió · 11:40 · falta mandar          │
│ El recorte de limpieza no se anota: ya está en la receta. La comida del personal y las     │
│ cortesías tampoco van acá.                                                                 │
└────────────────────────────────────────────────────────────────────────────────────────────┘
```

**A 390 px** son dos pasos: la lista y, al tocar un producto, el teclado con los motivos.

```
┌ Merma · Cocina ─────────────────────┐   ┌ ‹ Pescado A · gramos ───────────────┐
│ Anota: Nombre A.        [ cambiar ] │   │ ┌─────────────┐                     │
│ [ Buscar…                         ] │   │ │    800 g    │    [ g ]  [ kg ]    │
│ Lo de siempre                       │   │ └─────────────┘                     │
│ [ Pescado A ]      [ Aguacate ]     │   │    1      2      3                  │
│ [ Arroz ]          [ Salsa B ]      │   │    4      5      6                  │
│ Por lugar                           │   │    7      8      9                  │
│ [ Cámara 1 ]       [ Cámara 2 ]     │   │    ,      0      ⌫                  │
│ Anotado hoy · 2             [ Ver ] │   │ ¿Por qué? Tocá uno y queda anotada. │
└─────────────────────────────────────┘   │ [ Se venció o se puso feo         ] │
                                          │ [ Se cayó o se rompió ]  [ Otro…  ] │
                                          └─────────────────────────────────────┘
```

**Toques contados.** Producto de «Lo de siempre»: Anotar merma · mi nombre · producto · número · motivo = **4 más el
número**. Otra merma sin salir: producto · número · motivo = **2 más el número**. Por lugar: uno más. «Otro…»: la nota
corta y «Anotar». Deshacer la recién anotada: 1. Anular una de hoy: 2. El motivo es el botón que guarda, no hay
«Aceptar»: por eso el aviso queda 8 segundos con «Deshacer» y vale el freno de doble toque del conteo (`frenoToques.ts`).

| Dónde | Texto exacto |
|---|---|
| Inicio · título · quién · elegir | «Anotar merma» · «Merma · ‹Área› · hoy, ‹día›» · «¿Quién anota?» y arriba «Anota: ‹Nombre›. [ cambiar ]» · «¿Qué se tiró?» · «Buscar…» · «Lo de siempre» · «Por lugar» |
| Motivos de un producto | «¿Por qué? Tocá uno y queda anotada.» · «Se venció o se puso feo» · «Se cayó o se rompió» · «Otro…» |
| «Otro…» | «Contá en pocas palabras qué pasó.» (hasta 80 letras) · [ Anotar ] |
| Hecho | «Anotado: 800 g de Pescado A · se venció o se puso feo.» [ Deshacer ] |
| Pie fijo | «El recorte de limpieza no se anota: ya está en la receta. La comida del personal y las cortesías tampoco van acá.» |
| Número raro (por un tope fijo de la unidad, nunca por el stock) o repetido | «¿Seguro que son 24 botellas?» [ Sí ] [ Corregir ] · «¿Son 5 gramos o 5 kilos?» [ 5 g ] [ 5 kg ] · «Hace 3 min ya se anotaron 2 botellas de este producto. ¿Es otra?» [ Sí, es otra ] [ No, era esa ] |
| Anular | «¿Anular esta merma?» · «Me equivoqué de producto» · «Me equivoqué de cantidad» · «No era merma» · «Estaba repetida» → «Anulada. Queda a la vista, tachada.» · si no le toca: «Solo la anula quien la anotó o el jefe de ‹Área›.» · pasado el plazo: «Ya no se anula desde acá. Avisale al encargado.» |
| No lo encuentra | «¿No está? Solo se anota lo que se cuenta. Pedile al jefe que lo sume en "Lugares y orden".» |
| Sin señal | «Sin señal: quedó guardada en esta tablet y sale sola cuando vuelva.» · la fila dice «falta mandar» · sin lista: «Sin señal y sin la lista guardada en esta tablet: conectate una vez.» |

Nunca dice «pérdida», «faltante», «robo» ni un colón, un costo o un proveedor. «Anotado hoy» no muestra quién anotó.

**Sin señal.** La lista de productos es la que el conteo ya guarda en la tablet (`inv_aparato_catalogo`: nombre, unidad
y contenido). Anotar usa la cola del conteo (`colaConteo.ts`): se guarda antes de mandar, sale en orden y reintentar no
duplica; «Anotado hoy» muestra solo lo de esta tablet y lo dice. Una merma que todavía no salió se saca con «Deshacer»
(nunca llegó a la base); una que ya salió solo se anula, con señal. Si el aparato pierde la habilitación, lo anotado
espera y sale al habilitarlo de nuevo, como el conteo.

### 2.2 Gerencia (computadora y celular)

Inventario → «🗂 Ver conteos» → pestaña **«Merma»**, al lado de «Consumo». A 390 px, una tarjeta por producto.

```
┌ Ver conteos · [ Conteos ] [ Stock ] [ Consumo ] [ Merma ] ───────────── [ Barra ] [ Cocina ] ┐
│ Cocina · del lun 7 al lun 14-dic · 12 anotaciones · 8 productos · ₡ ‹monto› · Para mirar 2   │
│ Pescado A    1 200 g   se venció o se puso feo   se gastó 1 000 g   ₡ ‹monto›  ● para mirar  │
│ Aguacate     6 ud      se venció o se puso feo   se gastó 80 ud     ₡ ‹monto›  se repite     │
│ Dicho al cerrar el conteo (no resta): Cerveza B · 3 botellas · Anuladas: 1 · Días sin merma 2│
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Un toque en la fila abre cada anotación: día y hora, cantidad, motivo, nota, quién la anotó y desde qué tablet.
Acciones: [ Anular ] (con motivo) y [ Preguntar al jefe ] (la pregunta «a mano» de Dudas). No hay «Aprobar».

## 3. Qué se puede tirar

| Qué | Cómo se anota | Motivos que se ofrecen | Con las fichas en borrador de hoy | PR |
|---|---|---|---|---|
| **Un producto contado** (también una salsa o un caldo que se cuenta como producto, D-RI-4) | En la unidad en que se cuenta | Se venció o se puso feo · Se cayó o se rompió · Otro… | No necesita ficha. Anda desde el primer día | 1 |
| **Una preparación que no se cuenta** | La ficha y cuánto, en la unidad de su rinde | Sobró preparado · Se venció o se puso feo · Salió mal · Se cayó o se rompió · Otro… | Se guarda «qué y cuánto». No se desarma con un borrador: dice «falta la ficha» y cuenta sola cuando se publique (vale la primera publicada hacia atrás, D-RC-4) | 3 |
| **Un plato o un trago entero** | La ficha y cuántos | Salió mal · Volvió del salón · Se cayó o se rompió · Otro… | Igual. Mientras tanto sale en el informe como «3 Roll A · salió mal» y no resta de ningún producto | 3 |

- Son 6 motivos en total y nunca más de 5 a la vez. Hoy las 173 fichas de plato y de preparación están en borrador
  (medido): por eso el PR 1 es solo de productos.
- **Frontera con la cortesía (leído, recetario §2.10):** si el plato que salió mal se le regaló a alguien, es cortesía
  y va por el PoS en ₡0. «Volvió del salón» anota el plato que se tiró, una vez; el de reemplazo es venta o cortesía.
- **Unidades raras:** las reglas que ya usa el conteo (`conteoLogica.ts`: `admiteFraccion`, `contenidoTexto`, `eranKilos`).

| Caso | Qué hace |
|---|---|
| Envase (botella, litro, galón, cubeta, paquete) · gramos | Enteros y ¼ ½ ¾ · se teclea en gramos, [ kg ] multiplica por mil y menos de 50 pregunta «¿gramos o kilos?» |
| Por unidad **con** contenido («ud · 5 kg») | Se teclea en unidades o en kilos; la app divide por el contenido y guarda lo tecleado y lo convertido |
| Por unidad **sin** contenido (66 de 97 en Cocina, medido) | Solo unidades, con ¼ ½ ¾ donde el conteo ya las ofrece. Nunca se inventa un factor (RC-6) |
| Cambió la unidad del producto después | La fila guarda la unidad con la que se anotó. Si hoy es otra dice «falta un dato»: no convierte sola |
| Producto ya limpio contra entero | Solo importa con el rendimiento cargado (hoy 2 de 168). El PR 3 pregunta «¿Entero, como llega, o ya limpio?» |

## 4. Cómo entra en el consumo sin contarse dos veces

**Ejemplo (ficticio).** «Cerveza B», por botella, entre dos conteos.

| | Cantidad | De dónde sale |
|---|---|---|
| Había, lun 7 | 48 | conteo |
| Entró | 24 | compras del período |
| Quedó, lun 14 (número guardado a las 08:40) | 30 | conteo |
| **Se gastó** | **42** | 48 + 24 − 30. La merma no entra en esta cuenta |
| Lo que pide lo vendido | 36 | PoS por ficha (PR 10 del recetario) |
| Cortesías y comida del personal | 2 | su renglón propio (D-RC-7). No son merma |
| **Merma anotada** | **4** | mié 9, 21:05, se cayó o se rompió: 3 · lun 14, 08:20, se venció: 1 |
| **Sin explicar** | **0** | 42 − 36 − 2 − 4 |

Cuatro formas de contarla dos veces, y la regla que frena cada una:

| Error | Qué daría | Regla |
|---|---|---|
| Restar la merma del stock además del conteo | se gastó 46 · sin explicar +4 | La merma nunca entra en «había + entró − quedó»: el conteo ya no vio esas 4 |
| Sumar la respuesta de la duda («Se rompió o se tiró: 3») a las 3 ya anotadas | merma 7 · sin explicar −3 | La cantidad de una duda nunca se suma. La tarjeta muestra «Ya hay 3 anotadas el mié 9» |
| Anotar el recorte de limpieza | abajo | El recorte no tiene motivo en la lista: ya está en el rendimiento |
| Cargar al período que cierra la botella rota el lun 14 a las 21:10 | merma 5 · sin explicar −1 | Manda la hora: esa botella estaba entre las 30 contadas a las 08:40 |

**Con el rendimiento (ficticio).** Una ficha pide 800 g de «Pescado A» limpio y el vínculo dice que se aprovecha el
80 %: lo vendido pide 1 000 g del producto. Los 200 g de recorte ya están ahí; anotarlos como merma deja 1 200 g
explicados contra 1 000 gastados. Un plato tirado (PR 3) se desarma con la misma cuenta que lo vendido, así que el
rendimiento entra una sola vez: 100 g limpios son 125 g del producto.

**El mismo día del conteo decide la hora, no el día.**

| Lun 14 | Qué pasó | Período | Por qué |
|---|---|---|---|
| 08:20 | Al contar encuentran 1 vencida, la tiran y la anotan | 7 → 14 | No llegó a contarse: las 30 no la tienen |
| 08:40 | Se guarda el número de ese producto: es su corte | — | — |
| 21:10 | Se rompe 1 en el servicio y se anota | 14 → 21 | Estaba entre las 30 contadas |

- **Corte de un producto en una fecha:** la hora en que se guardó su número válido (`inv_conteo_lineas.contado_en`,
  267:57). Con varios lugares, la más tarde. Si el lugar se recuenta, vale la hora del reconteo: ese es el número que
  queda. Un conteo importado no tiene hora: vale la regla del día.
- **Hora de la merma:** la del servidor menos lo que esperó en la tablet, la regla que ya usa el conteo (302:286-299).
  Una tablet con el reloj corrido no cambia una merma de período.
- Una merma es del período A → B si corte(A) < hora ≤ corte(B). Lo decide **una sola** función interna
  (`_inv_merma_periodo`), para «Merma», «Consumo», las dudas y el PR 10. Las compras siguen con la regla del día
  (D-G22-2): no se toca. Una merma anotada entre el primer lugar y el último de un mismo producto (hoy, hasta 39
  minutos) se marca «durante el conteo» para gerencia.

**Con la respuesta de las dudas.** La spec de Dudas queda como se decidió: «Se rompió o se tiró» es una nota con
cantidad y cierra la duda. El encaje (PR 4) son cuatro cosas chicas:

1. La tarjeta «bajó» muestra lo ya anotado: «Merma anotada en la semana: 3 botellas (mié 9).»
2. La regla «bajó a menos de un tercio» descuenta la merma anotada antes del corte: quedó ≤ (había − merma) ÷ 3.
   Había 6, quedó 2, merma anotada 3: no hay duda.
3. Al tocar «Se rompió o se tiró» dice: «Lo que se tira se anota cuando pasa, en "Anotar merma". Esto queda como nota.»
4. Gerencia ve esa nota en «Merma», en el renglón «Dicho al cerrar el conteo (no resta)». No resta porque «un número
   solo cambia cuando cambia un hecho, nunca por una nota» (regla de las dos specs): lo anotado antes de ver el conteo
   es un hecho; lo dicho después de ver el número es una explicación.

**Con el costo del área y con el PR 10.** Cortesías y personal salen del costo del área (D-RC-7). La merma no: es
desempeño del área y queda adentro, con su renglón a la vista (decisión D-M4). Hasta el PR 10 no hay «lo que pide lo
vendido»: «Consumo» muestra «se gastó» y al lado «merma anotada», y la señal de §6 usa «más merma que lo gastado».

## 5. Modelo, funciones y permisos

### 5.1 ¿Tabla propia o tipo nuevo en `inv_movimientos`? Tabla propia

| Evidencia (leída) | Qué implica |
|---|---|
| `inv_movimientos` exige costo mayor que cero, moneda, tipo de cambio, proveedor, origen `fe` o `foto`, línea de origen y factor (208:203-236); dos checks atan el signo a «compra» y el origen a la factura | Una merma tendría que inventar costo y proveedor: justo lo que la tablet nunca ve. RC-1 prohíbe plata en tablas nuevas |
| `inv_stock` (304:391) e `inv_consumo_real` (304:462) dejan «sin regla», sin stock y sin consumo, a todo producto con un movimiento vigente que no sea compra o NC. La revisión repite la regla en el cliente (`revisionLogica.ts:374`) | La primera merma apagaría el consumo de ese producto. Habría que reemplazar dos funciones vivas y una pantalla en el mismo PR |
| `invCompras.contrato208.test.ts:104` exige que el libro acepte solo compra y nc. RC-9: el real y el teórico no escriben `inv_movimientos` | Es un contrato firmado, no un descuido |
| El libro no tiene `receta_id`, y el stock de hoy es último conteo más compras: no resta lo vendido | No puede guardar «1 Roll A» mientras su ficha esté en borrador. Y restar la merma sin restar las ventas daría un stock a medias: va al libro cuando vaya el consumo |

Tampoco se suma a N9 (`inv_consumo_fuera_venta`, cortesías y personal, PR 12 del recetario): no existe todavía (medido)
y lo firmado dice que no son merma. Comparten el patrón y, cuando llegue, la función que desarma una ficha en productos.

### 5.2 `inv_mermas` (lleva firma)

RLS prendida, sin políticas ni grants: todo por funciones `security definer` con `search_path` fijo. **Ninguna columna
de plata ni de proveedor.** Un disparador deja cambiar solo la anulación, una vez; no se borra ni se vacía.

| Columna | Qué es |
|---|---|
| `id` | Lo pone la tablet al elegir el producto: un reintento o un doble toque es la misma fila |
| `location_id` · `area` | Del aparato. Ninguna función usa un local por defecto |
| `producto_id` **o** `receta_id` | Exactamente uno. El PR 1 acepta solo producto; `receta_id` (FK a `inv_recetas`, 246) nace con la tabla para que el PR 3 no la cambie |
| `cantidad` · `unidad` · `tecleado` · `tecleado_unidad` | Mayor que cero, en la unidad de conteo de ese día (o del rinde), que queda guardada. Y lo que se tecleó, si la app convirtió |
| `motivo` · `nota` | Lista cerrada de §3. Con «Otro», la nota es obligatoria (hasta 80 letras) |
| `anotada_en` · `recibida_en` · `momento` | Reloj de la tablet · reloj del servidor · la hora que vale (§4) |
| `empleado_id` · `dispositivo_id` o `perfil_id` · `anulada_en`, quién y `anulada_motivo` | Quién anotó y desde dónde, como en `inv_conteo_envios` · la anulación; la fila queda |

### 5.3 Funciones

| Función | Qué hace | Quién | Escribe | PR |
|---|---|---|---|---|
| `inv_aparato_merma_hoy(credencial, área)` | Lo anotado hoy y ayer en el área, sin nombres ni plata, y «lo de siempre» (los 8 productos con más anotaciones en 30 días). Lista blanca de claves | Aparato habilitado para el área | No | 1 |
| `inv_aparato_merma_anotar(credencial, área, merma)` | Valida aparato, empleado activo del local y producto activo con lugar en esa área (`_inv_productos_del_area`). Mismo id y mismo contenido: «ya estaba». Mismo id con otro contenido: rechazo | Ídem, con nombre elegido | Sí | 1 |
| `inv_aparato_merma_anular(credencial, área, empleado, id, motivo)` | Anula con los plazos de §5.4. Repetida: «ya estaba anulada» | Quien la anotó o el jefe vigente | Sí | 1 |
| `inv_mermas(local, área, desde, hasta)` | Lista para gerencia. En el PR 1, en cantidades | Dueño, contador, manager de su local (`_inv_conteo_gerencia`) | No | 1 |
| `_inv_merma_periodo(local, A, B)` | La única definición de qué merma es de qué período | Interna | No | 2 |
| `inv_mermas_resumen(local, área, A, B)` | Por producto: merma, motivo, se gastó, colones y señales. El costo sale de la función compartida de costo a fecha del recetario (PR 9); si no está, de la misma regla de la 304 | Gerencia | No | 2 |
| `inv_merma_anular(id, motivo)` · `inv_merma_anotar(…)` | Con sesión, para gerencia | Gerencia de ese local | Sí | 2 |
| `inv_aparato_merma_fichas(credencial, área)` | Nombre y tipo de las fichas activas del área (Cocina incluye sushi). Sin contenido | Aparato | No | 3 |

Las del aparato llevan `grant … to anon`, como las del cierre (307:503-505): la credencial se valida adentro
(`_inv_aparato`). No se reemplaza ninguna función viva. Tope: 200 mermas por aparato y día (supuesto).

### 5.4 Permisos

| | Anota | Ve | Anula | Colones, señales y quién anotó |
|---|---|---|---|---|
| Personal del área (tablet) | Sí, con su nombre | «Anotado hoy» de su área, sin nombres | Lo suyo, el mismo día | **Nunca** |
| Jefe del área | Sí | Lo mismo | Lo de su área, hasta el final del día siguiente | **Nunca** |
| Manager (su local) · dueño | Sí (PR 2) | Todo | Sí, con motivo | Sí |
| Contador | No | Todo | Sí, con motivo | Sí |

Manager de otro local: 42501. Sin local asignado, ninguno. Se prueba con un usuario real de cada rol o su JWT, y la
lista blanca del aparato con la credencial real (regla 4 de ESTADO).

### 5.5 Idempotencia, anulación y casos borde

| Caso | Qué pasa |
|---|---|
| Reintento, doble toque o reloj absurdo | Un id, una merma: la cola guarda antes de mandar y dos envíos con el mismo id son uno (patrón de la 244). Un reloj absurdo se rechaza como «envío ilegible», igual que el conteo (mig 271) |
| Corregir | No se edita ni se borra: se anula y se anota de nuevo. Plazos de §5.4; el del día siguiente es el de cortesías y personal (recetario §2.10). Una anulada no cuenta y sigue a la vista |
| Llega tarde (tablet sin señal) o se anula después | No hay totales guardados: son lecturas y se recalculan. Entra al período de su hora, aunque el conteo ya esté cerrado |
| Producto que se cuenta en Barra y en Cocina (mig 304) | Se anota desde cualquiera de las dos tablets; suma al producto, una vez |
| Producto sin lugar de conteo · unido a otro o dado de baja | No aparece en la lista (texto de §2.1); anotarlo igual, como nota para gerencia, queda para después · la merma sigue al producto igual que sus líneas de conteo (sin verificar cómo lo hace hoy el catálogo) |
| Preparación que se cuenta como producto | Se queda en ese producto: nunca se desarma en ingredientes. Cuando exista N7, lo decide esa spec |
| Área sin jefe marcado · aparato revocado | Se anota igual y anula quien la anotó, o gerencia · no anota; lo que tenía en cola espera la habilitación |
| Merma mayor que lo que había | No se rechaza (el conteo puede estar viejo) ni se le dice nada a la tablet (D-RI-2). Va a las señales |
| Ficha que cambia de versión · Nosara | El plato tirado se desarma con la versión que valía ese día (`_recetario_vigente`, RC-10) · sin área habilitada para contar no hay botón; nada del diseño usa un local fijo |

## 6. Señales para gerencia, sin acusar

Por producto o por área, nunca por persona: ninguna lectura agrupa por quién anotó y no hay ranking. Quién anotó se ve
solo al abrir una anotación. Los umbrales son provisorios y se ajustan con 4 conteos.

| Señal | Regla (provisoria) | Texto en pantalla |
|---|---|---|
| Sube justo antes del conteo | La mitad o más de las anotaciones del período, en las 24 horas previas al corte (mínimo 4) | «La mayor parte de la merma de la semana se anotó el día del conteo (9 de 12). Conviene anotarla cuando pasa.» |
| Más merma que lo gastado | Merma anotada mayor que «se gastó». Desde el PR 10: mayor que lo que falta, más el margen de medida | «Pescado A: se anotó más merma (1 200 g) que lo que se gastó (1 000 g).» |
| Más de lo que había | Una anotación mayor que el último conteo más lo que entró | «Salsa B: se anotaron 5 galones y había 3.» |
| Dicho después del conteo | Respuestas «Se rompió o se tiró» de las dudas | «Dicho al cerrar el conteo (no resta): 3 botellas.» |
| Mucho «Otro» · anuladas | Más del 30 % de las anotaciones del área · más de 3 anuladas por semana | «4 de 12 anotaciones dicen "Otro". Mirá las notas: quizá falta un motivo.» · «Anuladas esta semana: 5.» |
| Nadie anota | Área con venta y ninguna anotación en 7 días | «Cocina no anotó merma esta semana. Lo normal es que algo haya.» |
| Se repite | Mismo producto y motivo en 3 de las últimas 4 semanas | «Aguacate se venció 3 semanas seguidas. ¿Se compra de más?» |

Cada señal lleva [ Preguntar al jefe ] y [ Visto ]. La más útil no es de abuso: «se repite» dice dónde bajar la merma.
«Nadie anota» pesa igual: en cocinas de hospital y de hotel, el registro hecho por el personal dejó afuera cerca del 30 % (Anexo).

## 7. Plan en PRs chicos

| PR | Qué entra | Valor apenas sale | Firma | Validación física |
|---|---|---|---|---|
| **1 · Anotar merma de un producto** | Migración: `inv_mermas`, el candado y las cuatro funciones del PR 1. En Satori Conteo: el botón, la pantalla de §2.1 y la cola sin señal. En «Ver conteos»: pestaña «Merma» de solo lectura, en cantidades. Guía 6.16 | Desde ese día queda anotado qué se tira y por qué. Gerencia lo lee sin WhatsApp | 🖊️ Sí: tabla nueva, y la tablet sin usuario escribe algo nuevo (`anon`) | 👁️ Sí: el dueño, con la tablet de Cocina |
| **2 · Entra en «Consumo», con señales** | `_inv_merma_periodo`, `inv_mermas_resumen`; columna «merma anotada» en «Consumo»; colones y las señales de §6; gerencia anula y anota | La merma deja de leerse como diferencia. Se ve qué producto se tira más, en plata | 🖊️ Sí: funciones que leen costos y que escriben | No (gerencia). Juez: el contador con 10 productos |
| **3 · Plato o preparación** | Elegir una ficha del área; guardar «qué y cuánto»; desarmar cuando la ficha esté publicada; «¿entero o ya limpio?» | Cocina anota «salió mal» y «volvió del salón» | 🖊️ Sí: amplía lo que lee la tablet | 👁️ Sí: tablet de Cocina |
| **4 · Encaje con Dudas** | Los cuatro puntos de §4. Necesita el PR 1 de Dudas en `main` | No se pregunta lo que una merma ya contesta | 🖊️ Sí: cambia `_inv_dudas_calcular` | Va con la de Dudas |

**Primera versión, lo más chica que sirve: el PR 1 solo.** No depende de fichas, de Dudas ni del PR 10. El desarme del
PR 3 comparte función con «lo que pide lo vendido» (PR 10): si el 10 no salió, el 3 guarda y espera. Se construye en
borrador; el estreno lo ordena el coordinador con la cola del 6-ene (supuesto: como Dudas). En staging las pantallas
las recorre un agente por rol; al dueño, solo las firmas y las dos validaciones con la tablet.

| PR | Criterio de aceptación | Prueba que muerde |
|---|---|---|
| 1 | Anotar un producto de «Lo de siempre» son 4 toques más el número. La respuesta del aparato no trae costo, proveedor ni stock (lista blanca, con la credencial real). El mismo id dos veces deja una fila. Sin señal no se pierde. Anular deja la fila con quién y cuándo. `inv_stock` e `inv_consumo_real` dan lo mismo antes y después | Sacar la unicidad del id → dos filas → cae · devolver un costo al aparato → cae · aceptar un producto de otra área o de otro local → cae · permitir borrar o cambiar la cantidad → cae · escribir en `inv_movimientos` → un producto pasa a «sin regla» → cae · escribir `cash_movements` → cae (I5) · cantidad 0 o negativa → cae · aparato revocado que anota → cae · manager de otro local → 42501 · mostrar quién anotó en la tablet → cae |
| 2 | Con el ejemplo de §4: merma 4 en el período 7 → 14 y 1 en el siguiente. «Se gastó» da 42 con mermas y sin ellas. Una anulada no cuenta. Un reconteo mueve el corte | Sumar la merma a «se gastó» → cae · cargar la de las 21:10 al período que cierra → cae · usar la hora del cierre del jefe en vez de la del número → cae · contar una anulada → cae · agrupar por persona → cae · un colón al jefe → cae |
| 3 | «1 Roll A · salió mal» con la ficha en borrador queda guardada y dice «falta la ficha». Al publicarla se desarma sola: 100 g limpios al 80 % son 125 g | Desarmar con un borrador → cae · aplicar el rendimiento dos veces o ninguna → cae · asumir conversión 1 → cae |
| 4 | Había 6, quedó 2, merma 3: no hay duda «bajó». La respuesta «Se rompió o se tiró: 3» no cambia ninguna columna | Sumar la cantidad de la duda a la merma → cae · que la nota cambie un número → cae |

## 8. Decisiones para el dueño

| # | Decisión | Opciones (recomendada primero) | ¿Firma? |
|---|---|---|---|
| **D-M1** | ¿Quién anota la merma en la tablet? | **(a)** Cualquiera del área, eligiendo su nombre; el jefe ve lo del día y anula · (b) Solo el jefe del área · (c) Cualquiera, y lo de más de cierta cantidad lo confirma el jefe · otro | Sí: lo ve el personal (va con la firma del PR 1) |
| **D-M2** | Lo que el jefe dice **después** de ver el conteo («Se rompió o se tiró») | **(a)** Sigue siendo nota: se muestra al lado de la merma y no resta · (b) Se guarda como merma «dicha después», también sin restar, y entra en el informe por motivo · (c) Resta como cualquier merma · otro | No para (a). Sí para (b) y (c): cambian la spec de Dudas |
| **D-M3** | Un plato o una preparación con la ficha en borrador | **(a)** Se anota igual, espera la ficha y cuenta sola cuando se publique · (b) No se puede anotar hasta que la ficha esté publicada · (c) Se anota por ingredientes, a mano · otro | Sí: define el PR 3 |
| **D-M4** | La merma, ¿queda dentro del costo del área? | **(a)** Sí: es desempeño del área, con su renglón a la vista · (b) No: renglón aparte, como cortesías y personal · otro | Sí: precisa D-RC-7 |

**Qué NO hace**

- No cambia un conteo, el stock ni «se gastó». No escribe `cash_movements`, `inv_movimientos`, compras ni Caja.
- No anota comida del personal ni cortesías (PR 12 del recetario) ni el recorte de limpieza (rendimiento).
- No muestra plata, costo ni proveedor en la tablet ni al jefe. No arma ranking por persona.
- No tiene «aprobar merma»: frena la carga, y lo que importa es que se anote. Gerencia mira señales y pregunta. No pide
  foto, balanza ni cámara. No manda correo ni WhatsApp.
- No reactiva «Movimientos» ni retira el libro viejo. No resta del stock: eso llega con el consumo en el libro.

## Anexo · Grok (G-050) contra el código, y lo que no se verificó

| Lo que dice Grok | Contra el código o la fuente |
|---|---|
| Única pantalla con merma: «Movimientos» (`InvMovimientos.tsx:21`), en pausa (`pantallasPausa.ts:18-20`) | Coincide para **anotar**. Falta: otras tres pantallas en pausa la leen o usan la palabra con otro sentido: el historial de «Stock» (`InvDashboard.tsx:263`), «Food Cost» (`InvFoodCost.tsx:83`) y «Merma %» de las recetas viejas (`InvRecetas.tsx:44`), que es un rendimiento |
| Escribe `inventory_movements`, cerrado salvo owner (232:67-68) | Coincide. Falta lo que impide reusarla: catálogo viejo, sin `location_id`, y en esa pantalla una compra escribe en Caja (`:93`). Medido: 74 filas, ninguna merma |
| `inv_movimientos.tipo` acepta solo compra y nc (208:206) | Coincide y se queda corto: además exige costo, moneda, proveedor, origen y factor (208:203-236). Ampliar el check no alcanza |
| Un tipo desconocido deja el producto «sin regla» (244:43-44; 291:28) | La regla coincide. Las líneas citadas son comentarios de versiones viejas: las funciones vivas están en la 304 (`inv_stock` :391, `inv_consumo_real` :462) y hay una tercera copia en el cliente (`revisionLogica.ts:374`) |
| La tablet no tiene merma · el rendimiento (298:159) no es merma | Coincide. Medido: solo 2 de 168 vínculos tienen rendimiento cargado |
| Patrón del mercado: producto → motivo de lista → cantidad; foto y nota opcionales; gerencia revisa | Toast (xtraCHEF): coincide. Restaurant365, en su página del móvil: ítem, unidad, cantidad, comentario opcional y **aprobación**; no muestra lista de motivos ni foto. MarketMan, Apicbase, Winnow y Leanpath: sin verificar |
| Estudio (Resources, Conservation and Recycling, feb-2026): cerca de 30 % sin registrar, hasta 80 % | Existe (vol. 226, 2026). Su resumen da 29,4 % y 30,7 % de promedio y hasta 80 %. Es de cocinas de hospital y de un hotel, no de restaurantes. El mes y «qué lo mejora» no salen del resumen: sin verificar |

Fuentes (24-dic-2026): `https://orbit.dtu.dk/en/publications/how-accurate-are-food-waste-tracking-systems-insights-from-health/` ·
`https://docs.restaurant365.com/docs/enter-a-waste-log-via-mobile` · `https://support.toasttab.com/en/article/xtraCHEF-Inventory-Waste` (copia del 24-oct).

**Sin verificar:** los PR en vuelo (#647 a #653) y las migraciones 308 a 314 no están en `main` y no se leyeron · cómo
sigue una línea de conteo a un producto unido · si el PoS marca el plato que volvió · que la función de costo a fecha
(PR 9) exista cuando salga el PR 2 · los umbrales de §6 y el tope de 200 por aparato · que el personal anote en el
momento (es la apuesta de toda la spec; se mide con la métrica de §1) · de los fabricantes se leyó una página de cada uno.

## Lo que cambió al construir el PR 1

| Spec | Construido | Por qué |
|---|---|---|
| §2.1 «¿No está? … Pedile al jefe que lo sume en "Lugares y orden".» | «¿No está? Solo se anota lo que se cuenta. Para que aparezca, sumalo al contar, con «+ Agregar» en el lugar donde se guarda.» | No era cierto: «Lugares y orden» de la tablet no suma productos (guía 6.16, Tarea 1 quater) |
| §2.1 «Anotar merma», un botón | Con la tablet habilitada para dos áreas, «Anotar merma de Barra» y «Anotar merma de Cocina» | Preguntar el área sería un toque más: así siguen siendo 4 |
| §2.1 al día siguiente, quien la anotó | «Es de ayer: solo la anula el jefe de ‹Área›.» | «Ya no se anula desde acá» no sería cierto: el jefe todavía puede. Sin jefe marcado, sí dice ese texto |
| §2.1 «Usa la cola del conteo» | Cola propia (`colaMerma.ts`) con las mismas garantías, una por local | La del conteo supone un lugar en cada envío, y con algo ahí no se puede cerrar |
| §2.1 «Deshacer» | La merma espera esos 8 segundos en la tablet antes de salir. Si ya se intentó mandar y no hubo respuesta, queda «falta deshacer»: con señal, la base dice si estaba y la anula (motivo «deshecha»); si no estaba, se saca. Si llegó y ya pasó el día, dice que quedó anotada y quién la anula | No se sabe si llegó: decir «no queda anotada» podía ser falso (ronda 2) |
| §2.1 inicio | Dice cuántas faltan mandar, deshacer o no se guardaron. «Descartar» pide confirmar | Una merma se podía perder sin que nadie se enterara (ronda 2) |
| §2.1 «Anota: ‹Nombre›» | A los 2 minutos sin tocar la pantalla (o al volver a prenderla) pregunta de nuevo «¿Quién anota?», sin perder lo tecleado. El nombre va también junto al teclado | La tablet es de todos: la próxima persona anotaba con el nombre de otra (ronda 3). Los 2 minutos son un criterio, no una medición |
| §2.1 «Anotado hoy» | Se lee al abrir, al volver a mirar la tablet y cada minuto | La app queda abierta días y varias tablets anotan en la misma área (ronda 2) |
| §2.2 período, «Días sin merma», «se gastó», «Dicho al cerrar el conteo» | Dos fechas a elección (7 días). Lo demás, en los PR 2 y 4 | El período entre conteos lo define `_inv_merma_periodo` (PR 2) |
| §3 en kilos, por unidad | Lo ofrece solo con el contenido en gramos. La base convierte; la tablet manda lo tecleado | Con el contenido en ml no hay kilos |
| §5.3 «lo de siempre» | Los primeros días está vacío: se busca por lugar (un toque más) | Sale de lo anotado |
