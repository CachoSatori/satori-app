# SPEC — «Pulso»: el feed de la mañana

**Estado:** PROPUESTA de diseño (28-nov-2026), verificada contra `main` = `023307d`. Es una spec de
**investigación / decisión**: no autoriza código. Cada PR de construcción necesita el OK del dueño, validación
física (son pantallas nuevas para gerencia y para el personal) y verificador independiente. **No pide esquema:**
todo lo que acá figura como «requiere dato nuevo» queda nombrado y sin diseñar.
**Insumos:** [SPEC-ventas-v2.md](./SPEC-ventas-v2.md) (motor de períodos, indicadores, roles) ·
[6.5 Mi Rendimiento](../sop-app/6.5%20Mi%20Rendimiento.md) (regla de privacidad del personal, migración 194) ·
[SPEC-caja-estandar.md](../diseno/SPEC-caja-estandar.md) y [ESTANDAR-reportes.md](../club-satori/ESTANDAR-reportes.md)
(línea de diseño) · [SPEC-compras-stock-costos.md](../inventario/SPEC-compras-stock-costos.md) §15 (P&L gerencial).
Todos los ejemplos de este documento usan cifras ficticias y redondas.

## 0. Resumen en una página

- **Qué es:** una pantalla con 6 a 8 tarjetas que se pasan con el dedo. Cada tarjeta dice **una sola cosa**: un
  número grande, su comparación y una frase en lenguaje claro. Sin tablas.
- **Cuándo:** cada mañana, con los datos hasta **ayer** (el último día cerrado, `N` de `periodos.ts`).
- **Para quién:** owner, manager y contador ven el negocio; el personal ve lo propio y al equipo solo en
  agregados, con la regla de «Mi Rendimiento».
- **De dónde sale:** de las funciones y módulos puros que ya usa Ventas v2. El MVP no necesita ninguna
  migración, ninguna Edge y ningún dato nuevo.
- **Cómo se genera (recomendación, §6):** en el cliente, al abrir, de forma determinista para la fecha. Sin
  tabla de tarjetas guardadas.
- **Dos cosas que hay que saber antes de decidir:**
  1. **«Tiempos de servicio» no existe como dato.** Lo que se mide hoy es el **tiempo sentado** (apertura del
     pedido → cobro). El tiempo de cocina o de entrega no tiene fuente (SPEC-ventas-v2 §11). La tarjeta del MVP
     ampliado se llama «Tiempo en mesa»; la de servicio queda como «requiere dato nuevo».
  2. **El 📤 de Ventas hoy comparte texto, no imagen** (`compartir` en `src/modules/ventas/SalonEnDetalle.tsx`).
     La imagen por Canvas ya existe en Caja (`src/modules/cash/comprobante.ts`). Pulso junta las dos cosas: el
     mismo botón y el mismo comportamiento de respaldo, con el PNG armado como lo arma el comprobante (§5.4).

## 1. Principios

1. **Una idea por tarjeta.** Etiqueta · cifra · un cambio con su base · una frase. Si hacen falta dos cifras,
   son dos tarjetas.
2. **Las reglas de Ventas v2 valen acá sin excepción** (SPEC-ventas-v2 §1): nunca un período en curso contra uno
   completo; cada cambio es un solo % y dice contra qué y qué fechas; lo que no se puede medir se dice («sin
   comparación», «dato incompleto»), nunca 0 ni −100 %; un número, una definición.
3. **Pulso no calcula nada propio.** Cada cifra sale de la misma función que la pantalla de Ventas que la
   muestra. Si Pulso y «Resumen» no coinciden, es un bug. La tarjeta lleva un enlace «Ver en Ventas» a la
   pestaña y el período de donde sale (gerencia) o a «Mi Rendimiento» (personal).
4. **Solo aparece lo que dice algo.** Una tarjeta sin novedad no ocupa lugar (§3).
5. **Mismo feed para el mismo rol y local.** Sin personalización ni azar: dos socios que abren Pulso el mismo
   día ven las mismas tarjetas en el mismo orden y pueden hablar de «la tercera».
6. **Frases por plantilla, no por IA.** Deterministas y con prueba, como `bajada()` de
   `src/modules/ventas/resumenV2.ts`. La redacción con IA queda fuera de esta spec.
7. **Multi-local desde el día uno** (§7).

## 2. Catálogo de tarjetas

**Cómo leer las tablas.** «Base» usa los nombres de `periodos.ts` (`BaseId`). «Fuente» es lo que existe hoy en
el repo; las rutas son relativas a `src/modules/ventas/` salvo que digan otra cosa. Las frases son ejemplos
con datos ficticios. Roles: **G** = owner, manager (solo su local) y contador · **P** = personal (salonero,
cajero, barman, barback, runner, cocina) · **F** = finanzas (ver §4.3).

### 2.1 Gerencia — diarias (datos de ayer)

| # | Tarjeta | Qué muestra | Comparación | Frase ejemplo | Rol | Regla de relevancia | Fuente |
|---|---|---|---|---|---|---|---|
| G1 | **Venta de ayer** | Venta neta del día `N` | Mismo día de la semana anterior (`anteriorEquivalente`); en gris, año pasado mismo día de semana (`anioMismoDiaSemana`) | «Ayer se vendieron ₡1.000.000: 10 % más que el jueves pasado.» | G | **Ancla:** sale siempre y va primera | `pos_ventas_resumen` (mig 190) → `cargarLecturaDeRangos` (`resumenV2Datos.ts`) → `cifrasDelRango` y `compararCifras` (`resumenV2.ts`); período `calcularPeriodo` tipo «ayer» (`periodos.ts`) |
| G2 | **Personas** | Personas atendidas ayer | Igual que G1 | «Entraron 100 personas, 20 más que el jueves pasado.» | G | Cambio ≥ 10 % contra la base | La misma lectura que G1 (`CifraId` `personas`) |
| G3 | **Venta por persona** | Venta por persona de salón (la única, D4), con «incluye X % estimado» | Igual que G1 | «Cada persona dejó ₡10.000. Entró más gente y gastó lo mismo.» | G | Cambio ≥ 5 % y 100 personas o más (`MUESTRA_CHICA_PERSONAS`); con menos, no compite | `ventaPorPersona` y `estimadorPorNeta` (`indicadores.ts`) sobre la lectura de G1 |
| G4 | **Quincena a la fecha** | Venta neta de la quincena de `N`, hasta `N` | Misma quincena del mes anterior, mismos días transcurridos | «La quincena va en ₡10.000.000, 5 % arriba de la de octubre a la misma fecha (1–12 oct).» | G | Sale siempre desde el día 3 de la quincena (antes es casi G1). Los días 1 y 16 pasa a ser el **cierre** (§2.2) | `calcularPeriodo` tipo «quincena» + `cifrasDelRango`; nombre con `nombreQuincena` (`tiemposV2.ts`) |
| G5 | **Lo más vendido ayer** | El producto con más unidades vendidas (categoría comida), con sus unidades | Su lugar en el mismo día de la semana anterior | «El más pedido fue el Rollo Ejemplo: 40 unidades. Segundo, la Entrada Ejemplo.» | G | Sale siempre que haya 50 unidades de comida o más en el día; compite más alto si el primero **cambió** contra la base | `pos_ventas_productos` (mig 198) → `masVendidos` (`productosV2.ts`) |
| G6 | **Meta del mes** | Avance contra la meta y proyección con su rango | Ritmo (avance ÷ parte del mes ponderada por día de semana) | «Vas al 60 % de la meta con el 50 % del mes. A este ritmo cerrás en ₡22.000.000 (± ₡1.000.000).» | G | Solo si hay meta cargada. Sale si el ritmo se aparta 5 puntos o más de 100 %, o los lunes | `proyectarMes` (`proyeccion.ts`); meta de `ventas_metas` (`getMetas`, `src/shared/api/ventas.ts`) |
| G7 | **Tiempo en mesa** | Mediana de minutos sentados del tamaño de mesa con más mesas ayer | La misma mediana en el mismo día de la semana anterior | «Las mesas de 3 a 4 personas estuvieron 70 minutos, 10 menos que el jueves pasado.» | G | 20 mesas o más medidas en ese tamaño y cambio ≥ 10 minutos. Si no llega, pasa a la semanal (§2.2) | `pos_ventas_tiempos` (mig 193) → `cargarTiempos` (`tiemposV2Datos.ts`), `SentadoRpc` (`tiemposV2Rpc.ts`). Límite conocido: las cuentas divididas quedan afuera |
| G8 | **Hora pico** | La hora con más venta de ayer y su parte del día | La hora pico del mismo día de la semana anterior | «El pico fue a las 20:00, con el 25 % de la venta del día.» | G | Solo si la hora pico cambió contra la base o concentra 30 % o más | `mapaHorasTodos` (`tiemposV2.ts`) sobre `horas` de `pos_ventas_tiempos` |
| G9 | **Mesas sin personas cargadas** | % de facturas de salón de ayer sin pax | Umbral fijo, sin base | «Al 8 % de las mesas de ayer le faltó cargar las personas. La venta por persona de hoy lleva más estimación.» | G | Solo si pasa el 5 % (`UMBRAL_SIN_PAX_PCT`). Es alerta: sube en el orden (§3) | `avisoCalidad` y `alertaDeAyer` (`resumenV2.ts`). **Sin nombres en la tarjeta:** el detalle por salonero queda en «Resumen» |
| G10 | **Delivery** | Venta neta de delivery de ayer y su parte de la venta | Igual que G1 | «El delivery fue el 15 % de la venta, el doble que el jueves pasado.» | G | Cambio ≥ 20 % y parte ≥ 5 % | `delivery_cts` de `dias` en `pos_ventas_resumen` (misma lectura que G1) |
| G11 | **Sin lecturas del PoS** | Aviso: el PoS no mandó datos de ayer o están incompletos | — | «Faltan datos de ayer: el PoS no respondió. Las cifras pueden cambiar.» | G | Solo si el latido falla. Va **primera**, antes de G1, y las demás salen rotuladas «dato incompleto» | `pos_ventas_latido` (mig 191); componente `AvisoFuentePos.tsx` |

### 2.2 Gerencia — de calendario

| # | Tarjeta | Qué muestra | Comparación | Frase ejemplo | Frecuencia | Regla de relevancia | Fuente |
|---|---|---|---|---|---|---|---|
| G12 | **Mejor día de la semana** | El día de más venta de la semana cerrada | Si es el mismo día que la semana anterior | «El sábado fue el mejor día: ₡2.000.000. La semana pasada había sido el viernes.» | Semanal (lunes) | Sale siempre los lunes | `calendario(...).mejor` (`tiemposV2.ts`) sobre `dias` de la 190, período «semana» |
| G13 | **Semana cerrada** | Venta neta de lunes a domingo | Semana anterior; en gris, misma semana ISO −364 días | «La semana cerró en ₡8.000.000, 5 % abajo de la anterior.» | Semanal (lunes) | Sale siempre los lunes | `calcularPeriodo` tipo «semana» + `cifrasDelRango` |
| G14 | **Suben y bajan** | El producto que más venta ganó en la semana (y, en la frase, el que más perdió) | Semana anterior | «Lo que más subió fue la Bebida Ejemplo (+₡100.000). Lo que más bajó, el Postre Ejemplo.» | Semanal (lunes) | Solo si el primero se movió 20 % o más | `subenYBajan` (`productosV2.ts`) |
| G15 | **Tiempo en mesa de la semana** | Mediana por el tamaño con más mesas | Semana anterior | «Esta semana las mesas de 1 a 2 personas duraron 60 minutos, igual que la anterior.» | Semanal (lunes) | Solo si G7 no salió ningún día de la semana | Igual que G7, con el rango de la semana |
| G16 | **Cierre de quincena** | Venta neta de la quincena cerrada y venta por día abierto | Misma quincena del mes anterior | «La 2.ª de noviembre cerró en ₡15.000.000: ₡1.000.000 por día abierto, 10 % más que la 2.ª de octubre.» | Quincenal (días 1 y 16) | Sale siempre; reemplaza a G4 ese día | `filasQuincenas` y `ultimasQuincenas` (`tiemposV2.ts`) |
| G17 | **Mes cerrado** | Venta neta del mes y si se llegó a la meta | Mes anterior; en gris, mismo mes −364 días | «Noviembre cerró en ₡30.000.000: 100 % de la meta y 5 % arriba de octubre.» | Mensual (día 1) | Sale siempre | `calcularPeriodo` tipo «mes» + `cifrasDelRango`; meta de `ventas_metas` |
| G18 | **La categoría que movió el mes** | La categoría que más cambió su parte del mix | Mes anterior, en puntos | «Las bebidas pasaron del 20 % al 25 % de la venta.» | Mensual (día 1) | Solo si el cambio es de 2 puntos o más | `categoriaQueMasMovio` y `mixDelPeriodo` (`productosV2.ts`) |
| G19 | **Bebidas por persona** | Bebidas por persona de salón en el mes | Mes anterior | «Cada persona tomó 1,5 bebidas, igual que en octubre.» | Mensual (día 1) | Solo si cambió 0,1 o más | `bebidasPorPersona` (`productosV2.ts`) con las personas de la venta por persona |
| G20 | **Regalías de la quincena** | Valor de cortesías y consumo interno sobre la venta | Quincena anterior equivalente | «Lo que no se cobró fue el 3 % de lo servido.» | Quincenal | — | **Espera la 3.4.** Hoy solo hay `regaliasDeLineas` (`salonDetalle.ts`) sobre el lector viejo de 90 días; descuentos por programa, anulaciones y refacturas → **requiere dato nuevo** (`pos_ventas_regalias`, SPEC-ventas-v2 §4.4) |
| G21 | **Día récord** | Aviso de que ayer fue el mejor día desde una fecha | Historia desde el primer día con datos | «Ayer fue el mejor jueves del año.» | Diaria, cuando pasa | — | Dato existe (`dias` de la 190), pero leer un año cada mañana es caro en el cliente: **va con precálculo o no va** (§6) |
| G22 | **Tiempo de servicio** | Minutos de comanda a entrega | — | — | — | — | **Requiere dato nuevo.** El PoS manda apertura del pedido y hora de cobro; las líneas no traen hora (SPEC-ventas-v2 §11) |

### 2.3 Personal — lo propio y el equipo en agregados

Todas salen de lo que el personal **ya ve** en «Mi Rendimiento». Pulso no le abre ninguna cifra nueva.

| # | Tarjeta | Qué muestra | Comparación | Frase ejemplo | Frecuencia | Regla de relevancia | Fuente |
|---|---|---|---|---|---|---|---|
| P1 | **Tu venta por persona** | Tu venta de salón ÷ tus personas, del último día que trabajaste | Tus mismos días del período anterior | «Ayer cada persona de tus mesas dejó ₡10.000, 5 % más que tu jueves pasado.» | Diaria (si trabajaste ayer) | **Ancla del personal** con ventas. Sin ventas ayer, no sale | `misIndicadores` y `comparacionesPersonales` (`evolucionPersonal.ts`) sobre tus facturas (`pos_ventas_tickets_rango`, mig 191: solo las de tu usuario del PoS) |
| P2 | **Tu semana** | Tu venta por persona de la semana a la fecha | Tu semana anterior a la misma fecha | «Vas en ₡10.000 por persona esta semana, igual que la pasada.» | Diaria | Cambio ≥ 5 % | `semanasPersonales` y `tendenciaVentaPersona` (`evolucionPersonal.ts`) |
| P3 | **El equipo** | Venta por persona **del local** en la semana a la fecha (proporción, redondeada a ₡100) | La tuya contra la del local | «El local va en ₡9.500 por persona. Vos estás un poco arriba.» | Diaria | Sale siempre que haya dato | `general` (proporciones del local) de `pos_mi_rendimiento_equipo` (mig 194) → `getEquipoAgregado` (`src/shared/api/rendimientoEquipo.ts`), `useEquipoAgregado.ts` |
| P4 | **Tu lugar en el equipo** | «N.º de M» en venta por persona, semana cerrada | Tu lugar de la semana anterior | «Quedaste 2.º de 6 en venta por persona.» | Semanal (lunes) | **Solo con 4 personas o más** con ventas (`k_min` de la 194). Con menos, la función no lo manda y la tarjeta no existe | Igual que P3 (`equipo.mi_posicion.prom_pax` y `equipo.de`) |
| P5 | **Tus bebidas por persona** | Tus bebidas ÷ tus personas, semana cerrada | Mediana del equipo (solo con 4 o más) o proporción del local | «Vendiste 1,6 bebidas por persona; el local, 1,4.» | Semanal (lunes) | Diferencia ≥ 0,1 | `misIndicadores` + `getEquipoAgregado` |
| P6 | **Tu mejor día** | Tu día de semana con mejor venta por persona, últimas semanas | — | «Tu mejor día viene siendo el viernes.» | Mensual (día 1) | 8 días trabajados o más en el período | `dowBreakdown` y `bestDowIndex` (`miRendimientoUtils.ts`) |
| P7 | **Tus propinas de la quincena** | Lo cobrado en la quincena cerrada (payout guardado al cerrar) | Tu quincena anterior | «En la 2.ª de noviembre cobraste ₡100.000 en 10 turnos.» | Quincenal (días 1 y 16) | Sale siempre que tengas turnos cerrados | La misma lectura de la pestaña «Propinas» de `MiRendimiento.tsx` (turnos cerrados; no recalcula nada de `tipCalculations.ts`) |
| P8 | **Tu ICP** | Tu ICP del mes | ICP del equipo, en puntos | «Tu ICP fue 11 %; el del equipo, 10 %.» | Mensual (día 1) | Solo saloneros; barra: «no aplica» (regla 5 de `ESTADO.md`) | `computeICP` e `icpVsTeam` (`miRendimientoUtils.ts`); `icp_equipo` de la 194 |
| P9 | **Tus mesas sin personas** | Cuántas de tus mesas de ayer quedaron sin pax | — | «Ayer 2 de tus mesas quedaron sin personas cargadas.» | Diaria, cuando pasa | 1 o más | Cálculo existente (`alertaMesasSinPax`, `indicadores.ts`) sobre tus facturas. Es la parte pendiente de la fase 2.4 de Ventas v2: conviene construirla una sola vez, para las dos pantallas |
| P10 | **El local, hoy** | Cómo le fue al local ayer, en % y sin monto | Mismo día de la semana anterior | «Ayer el local vendió 10 % más que el jueves pasado.» | Diaria | — | **Requiere dato nuevo:** la 190 rechaza a todo rol que no sea owner, manager o contador, y la 194 no devuelve el total del local. Pregunta D4 |

El personal que no factura (cocina, runner, barback) ve hoy solo P3, P7 y, si se aprueba, P10. Es poco: hay que
decidirlo a conciencia (pregunta D4).

### 2.4 Finanzas — mensuales, dependen del módulo de finanzas futuro

Ninguna se construye con esta spec. Se listan para reservarles el lugar y la regla.

| # | Tarjeta | Qué muestra | Frase ejemplo | Depende de |
|---|---|---|---|---|
| F1 | **Costo de producto** | Costo de ventas ÷ ventas, del mes, por rubro (alimentos, bebidas) | «El costo de alimentos fue 30 % de su venta, 2 puntos más que en octubre.» | **Requiere dato nuevo:** la vista `pl_mensual` de SPEC-compras-stock-costos §15 (FE asociadas a cuenta + dos conteos completos del día 1). Sin conteo completo la tarjeta dice «sin conteo»: no estima |
| F2 | **Planilla sobre ventas** | Mano de obra ÷ venta neta del mes | «La planilla fue el 25 % de la venta.» | **Requiere dato nuevo:** Planilla (salarios está en pausa; SPEC-compras §15 deja la línea en «sin dato») |
| F3 | **Costo primo** | Costo de ventas + mano de obra, sobre la venta | «Costo primo: 55 %.» | F1 y F2. Sin mano de obra no se muestra (misma regla de §15) |
| F4 | **Punto de equilibrio** | Venta mensual que cubre los costos fijos, y en qué día del mes se alcanzó | «Este mes se cubrieron los costos el día 20.» | **Requiere dato nuevo y una definición:** hace falta separar costos fijos de variables; §15 no lo hace. Pregunta D7 |

`/finanzas` (`src/modules/finanzas/FinanzasModule.tsx`) existe, pero mezcla «Real» cargado a mano con datos
vivos: no se usa como fuente de tarjetas hasta que el P&L gerencial esté firmado y construido.

## 3. Orden y tope diario

> **Cambiado por el dueño el 29-nov (§9, D2 y D3):** tope de **12** todos los días y orden «avisos y lo del día
> primero; después semana, quincena y mes». Lo que sigue en esta sección es el diseño del 28-nov; donde no coincida,
> manda §9.

**Tope:** 6 tarjetas un día común; **8** los días con cierre de calendario (lunes, 1 y 16). No hay mínimo: si
solo tres tarjetas dicen algo, salen tres. El aviso G11 no cuenta para el tope.

**Selección** (función pura, misma entrada → mismo feed):

1. Se arman las **candidatas** del rol, el local y la fecha: las diarias, más las de calendario que tocan ese día.
2. Se descartan las que no pasan su regla de relevancia (§2), las que no tienen dato y las de muestra chica que
   no son ancla.
3. Se ordenan por **grupo** y, dentro del grupo, por puntaje:

| Orden | Grupo | Tarjetas | Puntaje dentro del grupo |
|---|---|---|---|
| 0 | Estado del dato | G11 | — |
| 1 | Ancla | G1 (gerencia) · P1 (personal) | — |
| 2 | Cierres de calendario | G17, G16, G13, G12 · P7, P8, P4 | Mes → quincena → semana |
| 3 | Alertas | G9 · P9 | — |
| 4 | Novedades | El resto | \|cambio\| ÷ umbral de la tarjeta, de mayor a menor; empate, orden del catálogo |

4. Se corta en el tope. Lo que queda afuera no se muestra ni se anuncia («y 3 más» invita a seguir pasando sin
   que haya nada distinto).

**Reglas de borde:**

- **Ayer no hubo ventas** (local cerrado): una sola tarjeta, «Ayer no hubo ventas en {local}», más las de
  calendario si tocan.
- **Sin base** (local nuevo, o la base cae antes del primer día con datos, `PRIMER_DIA_CON_DATOS`): la tarjeta
  sale con «sin comparación» y no compite en Novedades.
- **Día no cerrado todavía:** el Pulso de la fecha `D` (con `N` = `D` − 1) queda disponible a las **06:00 CR**.
  Antes, la pantalla muestra el del día anterior, rotulado con su fecha. La hora es un parámetro por local.
- **Días anteriores:** como el feed es determinista, «‹» y «›» recorren los Pulsos de otros días sin guardar nada.
- **Umbrales:** los de §2 son de partida. Viven como constantes con nombre en un solo módulo (por local cuando
  haga falta) y se recalibran con una medición de solo lectura a las dos semanas de uso (pregunta D9).

## 4. Privacidad por rol

### 4.1 Gerencia (owner, manager, contador)

- Ven exactamente lo que ya ven en Ventas v2 (`TABS` de `ventasTabs.ts`, SPEC-ventas-v2 §6). Pulso **no agrega
  permisos**: llama a las mismas funciones, que validan el rol adentro.
- El manager, solo su local. Deuda conocida: la 190 no limita al manager a su local (la 193 y la 198 sí, con
  `puede_ver_local`). Pulso no la agrava ni la arregla; se salda con la migración ya anotada en el backlog,
  antes de Nosara.
- **Ninguna tarjeta de gerencia lleva nombres de personas**, ni siquiera las que el rol podría ver en «Equipo».
  Motivo: cada tarjeta sale del teléfono como imagen. El ranking por salonero se queda en «Equipo».
- Nunca medios de pago ni `clase_ingreso` (regla 6 de `ESTADO.md`).

### 4.2 Personal

La regla es la de la migración 194 (decisión del dueño del 18-nov, opción C), aplicada tal cual:

| Qué | Regla en Pulso |
|---|---|
| Lo propio (ventas, personas, propinas, ICP) | Siempre. Ventas solo de las facturas que el PoS tiene a su usuario (mig 191) |
| Proporciones del local (venta por persona, bebidas por persona, comida por persona, ticket por ítem) | Siempre, redondeadas a ₡100 |
| Posición «N.º de M», mediana y promedio por persona | Solo con **4 personas o más** con ventas en el período. Con 3 o menos, la función no los manda y la tarjeta no se arma (no hay «tarjeta gris» que delate el tamaño del grupo) |
| ICP del equipo | Siempre (decisión del 18-nov) |
| Una fila, un monto o un nombre de otra persona | **Nunca.** Tampoco «el mejor del equipo», ni «le ganaste a…» |
| Total de ventas o de personas del local | **No** (hoy no lo ven). Cambiarlo es la pregunta D4 |
| Otro local | Nunca: solo el suyo |
| Competencias | **No entran en Pulso.** En «Mi Rendimiento» muestran el nombre y los puntos del líder; una imagen compartible con ese nombre no cumple la regla de arriba |
| Período mínimo de las tarjetas de equipo | La **semana**, no el día: con grupos de 4 a 6, un agregado diario se acerca demasiado a la cifra de una persona. «Mi Rendimiento» ya permite el día; Pulso elige no bajar de la semana |

**Cómo se hace cumplir (para el PR de construcción):** el catálogo es una lista tipada con `roles` por tarjeta,
como `TABS`; el personal nunca llama a las funciones de gerencia (igual lo rechazarían con 42501); una prueba
recorre todos los roles y falla si una tarjeta G o F queda visible para un rol P; otra revisa que el texto y la
imagen de las tarjetas P no contengan nombres del fixture. «Ver como» no sirve para validar esto (regla 4 de
`ESTADO.md`): va con un usuario real de cada rol, con `satori-verificar`.

### 4.3 Finanzas

Las F siguen el permiso de SPEC-compras §15: owner y contador; el manager, lo de su local si el dueño lo
habilita. El pedido original dice «dueños y gerencia»; la diferencia es la pregunta D6.

### 4.4 La imagen compartida

- Lleva local, fecha, la cifra, la base y la frase. Nada más: sin usuario, sin enlaces, sin nombre de persona.
- Compartir es una decisión de quien toca el botón; la app no manda nada sola y no guarda la imagen.
- Para el personal, ver pregunta D5.

## 5. UX en el teléfono

### 5.1 Dónde vive

Un módulo propio, «Pulso» (`/pulso`), visible para todos los roles activos salvo `proveedor`, con las tarjetas
que le tocan a cada uno. Se suma a la lista de `src/shared/layout/modulos.ts`. Alternativas en la pregunta D1.

### 5.2 Pantalla y gesto

> **Cambiado otra vez el 30-nov (§9, v2):** post de Instagram en un feed libre, con foto, comentario y días hacia atrás.
>
> **Cambiado por el dueño el 29-nov (§9, D2):** estilo Reels. Cada tarjeta ocupa la pantalla y se pasa en
> **vertical**, una por pantalla (`scroll-snap` vertical, sin biblioteca), con indicador discreto al costado, botones
> arriba/abajo de 48 px, teclado ↑ ↓ y zonas seguras del teléfono. Igual en computadora (sin grilla). Lo que sigue es
> el diseño del 28-nov.

- **Una tarjeta por pantalla**, a lo ancho, que se pasa **de costado**. Con `scroll-snap` de CSS: el gesto es
  el desplazamiento nativo, sin biblioteca nueva, y lector de pantalla y teclado funcionan sin trabajo extra.
- Arriba: «Pulso», la fecha en palabras («viernes 27 de noviembre»), el **local** (selector si hay más de uno)
  y una fila de rayitas de avance, una por tarjeta.
- Botones «Anterior» y «Siguiente» visibles (no solo el gesto), de 48 px (`--toque`), al alcance del pulgar. En
  pantallas de 700 px o más, las tarjetas van en grilla de dos o tres columnas y no hay carrusel.
- El deslizamiento deja 16 px libres en los bordes para no pelear con el gesto de «atrás» del sistema.
- Última posición: «Eso es todo por hoy» con el enlace a Ventas o a Mi Rendimiento. No es una tarjeta.

### 5.3 Anatomía de la tarjeta (línea de los SOP)

Tokens y piezas de [SPEC-caja-estandar](../diseno/SPEC-caja-estandar.md) §2–§4, dentro de la clase `.est`:

| Parte | Regla |
|---|---|
| Fondo | Crema (`--c-crema`), sin sombra; filete de oro arriba (pieza «Cifra») |
| Etiqueta | DM Sans 500 · 13 px, gris, en minúsculas: «venta de ayer · {local}» |
| Cifra | DM Sans 600 con `tabular-nums`. Tamaño nuevo «cifra de tarjeta», 56 px, que baja hasta 36 px si no entra: **nada se corta ni se trunca**. Va a validar en el pase de diseño |
| Cambio | Una línea: flecha, %, y contra qué con fechas. Musgo si sube, laca **solo** si es mala noticia, gris si es muestra chica o «sin comparación». Nunca el color solo: siempre flecha y palabra |
| Frase | DM Sans 400 · 15 px, hasta tres líneas. Voseo. Dice qué pasó y, si se sabe, por qué |
| Pie | «Ver en Ventas» (botón de texto, oro-texto) y compartir |

Sin emojis como ícono en títulos ni botones (regla de texto de Caja). El 📤 de hoy se mantiene mientras Ventas
lo use; cuando llegue el pase de diseño, cambia en los dos lados por el ícono de compartir de Tabler. El Daruma
queda chico en la cabecera, como marca; no habla.

### 5.4 Compartir como imagen

- Mismo botón y misma etiqueta que en Ventas («Compartir»), con `aria-label` «Compartir esta tarjeta».
- La imagen se dibuja en un Canvas (1080 × 1350, proporción 4:5, que WhatsApp muestra entera en el chat),
  esperando `document.fonts.ready`, y sale por `navigator.share({ files })` si `canShare` lo permite. Es el
  camino de `comprobantePNGBlob`, `puedeCompartirArchivos` y `compartirComprobanteWhatsApp` en `src/modules/cash/comprobante.ts`; se copia el patrón en un
  módulo de Pulso, **sin tocar Caja**.
- Respaldo, en este orden: compartir la **frase** como texto (lo que hace hoy el 📤 de Ventas) → descargar el
  PNG → copiar la frase («✓ Copiado»).
- Sin dependencia nueva (nada de capturar el DOM).

### 5.5 Estados

| Estado | Qué se ve |
|---|---|
| Cargando | La silueta de una tarjeta (etiqueta, cifra y frase en panel), sin girador. Las tarjetas aparecen cuando su lectura llega; el orden final se fija con todas y no salta después |
| Vacío | «Ayer no hubo ventas en {local}.» o, para el personal sin ventas ni turnos, «Todavía no hay nada tuyo para mostrar. Cuando trabajes un turno, aparece acá.» |
| Error de una fuente | Las tarjetas de esa fuente no salen; al final, un aviso (tono atención): «No se pudieron leer 2 tarjetas. Reintentar». Nunca una cifra en 0 |
| Error total | Aviso (tono error) con «Reintentar» y el enlace a Ventas |
| PoS sin lecturas | G11, primero |
| Sin conexión | Aviso «Sin conexión». **No se guardan cifras en el teléfono** en el MVP: hay teléfonos compartidos y el feed se rearma en segundos al volver la señal |
| Antes de las 06:00 | El Pulso anterior, con su fecha a la vista |

### 5.6 Accesibilidad

- El carrusel es una región con nombre («Pulso del 27 de noviembre»); cada tarjeta, un `article` con
  «Tarjeta 2 de 6» y su etiqueta. Flechas del teclado y Tab recorren todo.
- La cifra se lee con su unidad y su comparación en una sola oración (el mismo texto de la frase sirve de
  alternativa de la imagen compartida).
- Contraste: el oro nunca como texto chico (`--c-oro-texto`); laca y musgo sobre crema cumplen para texto.
- `prefers-reduced-motion`: sin animación de entrada ni desplazamiento suave.
- Texto agrandado por el sistema: la cifra se ajusta y la frase puede pasar a cuatro líneas; nada se superpone.
- Ancho mínimo probado: 390 px (el de Caja).

## 6. Generación: en el cliente o con precálculo

| | **A · En el cliente, al abrir** | **B · Precálculo cada mañana** |
|---|---|---|
| Cómo | Módulo puro `pulso.ts`: recibe lecturas de las funciones existentes y devuelve la lista ordenada. Caché en memoria por sesión, como `resumenV2Datos.ts` | Tarea programada que escribe las tarjetas del día en una tabla nueva, por local y rol; la pantalla solo lee |
| Esquema | Ninguno | Tabla nueva, política por rol, tarea programada: **migración y firma** |
| Privacidad | La de las funciones que ya existen; no hay copia de cifras por persona | Guarda filas por empleado con cifras personales: superficie nueva que hay que proteger y auditar |
| Frescura | Siempre lo último; si se corrige una factura, la tarjeta cambia sola | Queda la foto de la madrugada; corregir obliga a regenerar |
| Costo por apertura (gerencia, MVP) | 2 lecturas de `pos_ventas_resumen` (una ventana de unas 8 semanas, que cubre ayer, su base, la quincena, la quincena base y el respaldo del estimador; y unos días del año pasado) + 2 de `pos_ventas_productos` (ayer y su base). **4 pedidos, sin líneas crudas.** Es menos que abrir «Resumen» en «Mes». **Real con las tarjetas del 29-nov (medido en el código, `pulsoDatos.ts`):** ≈ 10 a 14 pedidos en paralelo y sin repetidos — 190 y mesas internas de la 193 (uno de cada uno por tramo: 2 a 3 tramos), 198 (2; 4 el día 1), tiempos de la 193 (2), metas (1, solo el local principal) y latido (1); sin los nombres de los saloneros. Bajarlo de ahí pide juntar todo en una sola función o en una tabla del día: es el precálculo (B), con migración y firma | 1 pedido |
| Costo por apertura (personal) | Lo mismo que abrir «Mi Rendimiento» en «Semana» | 1 pedido |
| Costo de construir | 2 a 3 PRs chicos de pantalla | Lo de A, más migración, tarea, monitoreo y vuelta atrás |
| Avisar «ya está tu Pulso» (push, WhatsApp, correo) | No puede | Puede |
| Ventanas largas (G21 récords) y F1–F4 | Caras o imposibles | Naturales |
| Historial | Se recalcula cualquier día pasado | Guardado |

**Recomendación: A.** Cumple «cada mañana con los datos de ayer» sin esquema, sin firma y sin copia de datos
personales, y con el mismo número que Ventas por construcción. «Se genera» quiere decir acá que la fecha lo
determina: quien abra a las 7 y quien abra a las 11 ven lo mismo. **B se reconsidera** cuando aparezca una de
tres cosas: que el dueño quiera recibir el Pulso sin abrir la app (pregunta D8), las tarjetas de ventana larga,
o las F (que de todos modos van a salir de una vista mensual precalculada). Pasar de A a B no cambia la
pantalla: `pulso.ts` es el mismo; cambia quién lo ejecuta.

**Límite de A que hay que aceptar:** la tarjeta G21 (récord) queda afuera, y abrir Pulso con mala señal tarda
lo que tarda «Resumen».

## 7. Multi-local

- Local como parámetro de todo: `pulso.ts` no conoce ningún local por nombre. Lista y orden con
  `getLocalesVentas` (`resumenV2Datos.ts`) y `ordenarLocales` / `localPorDefecto`
  (`src/shared/utils/ordenLocales.ts`): activos primero, Santa Teresa por defecto (D16).
- Con un solo local no hay selector. Con más de uno, el owner y el contador eligen; el manager ve el suyo; el
  personal, el suyo sin selector.
- La etiqueta y la imagen de cada tarjeta llevan el nombre del local.
- Umbrales, hora de disponibilidad y metas, por local.
- Tarjeta «los dos locales lado a lado»: más adelante, con Nosara (SPEC-ventas-v2 §10.2).
- Deuda que Pulso hereda y no agrava: `LOCAL_POR_DEFECTO` fijo en Ventas y las funciones 067, 080 y 190 sin
  límite de local para el manager (`PROMPT-CONTINUACION.md`).

## 8. Fases

| Fase | Qué entra | Tarjetas | Necesita | ¿Firma? |
|---|---|---|---|---|
| **1 · MVP gerencia** | Módulo `/pulso`, carrusel, selección y tope, compartir como imagen, estados, guía SOP nueva | **G1, G2, G3, G4, G5** + el aviso G11 | Solo lo que existe (migs 190, 191, 198) | OK + validación física + verificador (pantalla nueva) |
| **2 · Calendario y tiempos** | Tarjetas de lunes, de quincena y de mes; meta; tiempo en mesa. **29-nov:** G6–G10, G12, G13 y G16–G19 pasaron a la fase 1 (§9); quedan acá G14 (no va, decisión del dueño) y G15 | G6, G7, G8, G9, G10, G12, G13, G14, G15, G16, G17, G18, G19 | Solo lo que existe (mig 193 además) | OK + validación física |
| **3 · Personal** | Pulso para el personal, con recorrido por rol en staging (`satori-verificar`) | P1 a P9 | Solo lo que existe (mig 194). P9 junto con la 2.4 de Ventas v2 | OK + validación física + verificador (privacidad) |
| **4 · Lo que espera a otros** | G20 con la 3.4 de Ventas · P10 si se decide · G21 y avisos si se pasa a precálculo | G20, G21, P10 | **Dato nuevo** en cada caso | **Firma** en cada uno |
| **5 · Finanzas** | Tarjetas mensuales de P&L | F1 a F4 | P&L gerencial (SPEC-compras §15), Planilla y la definición de D7 | **Firma** |

El MVP tiene cinco tarjetas y todas apuntan a una fuente que existe hoy (§2.1). La fase 3 no depende de la 2:
si el dueño prefiere que el personal lo tenga antes, se invierten.

**Aceptación del MVP (para el PR de construcción):** para una fecha y un local, las cifras de G1 a G4 son las
de «Resumen» con período «Ayer» y «Quincena», y la de G5 la de «Productos» con «Ayer» (prueba de paridad) ·
misma entrada, mismo feed · nunca más de 6 u 8 · reloj fijo de noche en CR (23:30 CR) · un rol P no recibe
ninguna tarjeta G · la imagen no se corta a 390 px · ~~4 pedidos o menos al abrir~~ ≈ 10 a 14 en paralelo con las tarjetas del 29-nov (§6; menos pide precálculo) · ningún sagrado tocado ·
mutación: sacar el recorte «a la fecha» de G4 → cae la prueba.

## 9. Preguntas abiertas para el dueño

| # | Decisión | Opciones | Recomendación |
|---|---|---|---|
| D1 | Dónde vive Pulso | **A** módulo propio `/pulso` para todos · **B** primera pestaña de Ventas (gerencia) y de Mi Rendimiento (personal) · **C** arriba del Inicio | **A.** Una sola pantalla y una sola guía; el Inicio queda para pendientes. Más adelante puede ser el aterrizaje de la mañana |
| D2 | Gesto | **A** de costado, una tarjeta por pantalla · **B** hacia abajo, como una lista de tarjetas | **A.** Es lo que pidieron («deslizables») y obliga a una idea por tarjeta |
| D3 | Tope diario | **A** 6 un día común y 8 con cierre (lunes, 1 y 16) · **B** siempre 7 · **C** siempre 8 | **A** |
| D4 | ¿El personal ve cómo le fue al local (P10)? | **A** no: solo proporciones, como hoy · **B** sí, en % contra la semana anterior y sin monto (requiere dato nuevo y firma) · **C** sí, con el monto | **A** para arrancar. **B** si quieren que cocina, runner y barback tengan un Pulso con contenido; es una decisión de privacidad, no técnica |
| D5 | ¿El personal puede compartir sus tarjetas como imagen? | **A** sí, todas las suyas · **B** solo las propias, no las de equipo ni la de propinas · **C** no | **B** |
| D6 | Quién ve las tarjetas de P&L | **A** owner y contador; manager si el dueño lo habilita por local (lo que dice SPEC-compras §15) · **B** owner, manager y contador siempre | **A,** para no tener dos reglas distintas sobre el mismo dato |
| D7 | Punto de equilibrio: cómo se define | **A** costos fijos del mes ÷ margen de contribución (%), con la separación fijo/variable hecha por el contador sobre las cuentas de `/finanzas` · **B** una cifra fija por local que carga el dueño y se revisa cada temporada · **C** no se hace | **A,** cuando exista el P&L gerencial; pedirle la clasificación al contador junto con la lista de cuentas (P1). Mientras tanto, nada |
| D8 | ¿Tiene que llegar solo (aviso o WhatsApp a las 7) o alcanza con abrirlo? | **A** alcanza con abrirlo · **B** aviso de la app · **C** imagen por WhatsApp o correo | **A** en las fases 1 a 3. B o C obligan al precálculo (§6, firma); se decide con uso real |
| D9 | Umbrales de relevancia (§2) | **A** arrancar con los propuestos y recalibrar con una medición de solo lectura a las dos semanas · **B** medir primero en prod (solo lectura) y fijar después | **A** |
| D10 | «Tiempos de servicio» | **A** tarjeta «Tiempo en mesa» con el tiempo sentado, que ya existe · **B** esperar a tener la hora de salida de cocina (dato nuevo, hoy sin fuente) | **A,** rotulada como lo que es |
| D11 | «Lo más vendido»: cómo se cuenta | **A** por unidades, solo comida, con la bebida en la frase · **B** por venta en colones · **C** dos tarjetas, comida y bebida | **A** |

**Decidido por el dueño (28-nov):** las once según la recomendación — D1 A (`/pulso`), D2 A, D3 A, D4 A, D5 B, D6 A, D7 A, D8 A, D9 A, D10 A, D11 A. La construcción de la fase 1 va con su OK aparte.

**Cambiado por el dueño (29-nov, 00:40 CR), después de validar la fase 1 en staging:**

| # | Antes | Ahora |
|---|---|---|
| D2 | A · de costado, una tarjeta por pantalla | **Vertical, pantalla completa, estilo Instagram/Reels:** cada tarjeta ocupa la pantalla y se desliza hacia arriba, una por pantalla, con `scroll-snap` vertical (sin biblioteca). Indicador de posición discreto, sin cortes a 390 px, zonas seguras del teléfono (notch y barra inferior), accesible con teclado y lector (↑ ↓ y botones «Tarjeta anterior / siguiente»). «Compartir» y «Ver en Ventas» siguen en cada tarjeta |
| D3 | A · 6 un día común y 8 con cierre | **Hasta 12 por día**, con la misma regla de relevancia. Orden: aviso del PoS → ancla → alertas del día (G9) → lo del día por puntaje → cierres en orden fijo, semana (G13, G12) → quincena (G16) → mes (G17, G18, G19). G11 no cuenta para el tope |
| Fases | Fase 1 = G1–G5 + G11 | **Pasan a la fase 1:** diarias G6 meta del mes, G7 tiempo en mesa, G8 hora pico, G9 mesas sin personas, G10 delivery · lunes G12 mejor día y G13 semana cerrada · días 1 y 16 G16 cierre de quincena (es el cierre que ya hacía G4 esos días: una sola tarjeta) · día 1 G17 mes cerrado, G18 la categoría que movió el mes y G19 bebidas por persona. **G14 no va.** G15 sigue en la fase 2 |

**Cambiado por el dueño (30-nov, 08:29 y 08:36 CR), después de validar en el teléfono («está muy bien»), antes del
merge — v2:**

| Tema | Antes (29-nov) | Ahora (30-nov) |
|---|---|---|
| Formato | Una tarjeta por pantalla, estilo Reels, con scroll-snap | **Post de Instagram, uno por tarjeta**, en un feed que se baja libre (sin snap). Cabecera: la **fecha del dato**; a la derecha, chicos, «Ventas» (Ver en Ventas) y «Compartir». Imagen **cuadrada** con una **foto de fondo** y la tarjeta de información encima (número grande y comparación), legible sobre cualquier foto (panel crema + velo). Debajo, el **comentario**: la frase y 2–3 líneas de **contexto** |
| Contexto | — | Plantillas por tarjeta, **sin IA**, con datos que ya se leen (sin pedido nuevo): G1 el mismo día de semana de las últimas 8 semanas y el promedio por día del mes · G2 mesas y personas por mesa · G3 venta de salón y personas (estimadas) · G4 días abiertos y venta por día contra la quincena anterior · G16/G17 días abiertos y el mejor día · G5 cuánto suman los tres primeros · G6 lo que hace falta por día · G7 mesas medidas y qué mide · G8 la hora que siguió al pico · G9 cómo se estima · G10 el delivery de la base y el resto de ayer · G12 parte del mejor día · G13 promedio por día contra la anterior · G18 el mix · G19 bebidas y personas · G0, G11 qué hacer |
| Días | «‹ ›» para otro día | Al terminar un día **sigue el anterior** (separador con la fecha), leído **recién al llegar**, hasta **30 días** atrás |
| Dónde | `/pulso` dentro del layout de la app | `/pulso` como **experiencia propia**: sin el menú ni el layout de módulos, con la misma sesión y los mismos roles (owner, manager, contador) y «Volver a la app». «Ver en Ventas» abre Ventas con el período del dato |
| Fotos | — | **Set fijo** dentro de la app (`src/modules/pulso/fotos/`), elegido al azar de forma **estable** por fecha + tarjeta. El dueño revisa una carpeta curada de ~28 fotos de platos y cócteles (sin personas) y entran como archivos (~1080 px, ≤ 200 KB). Sin fotos: fondo de la paleta de los SOP. **Descartado (08:36):** Drive en vivo con una Edge y cuenta de servicio |

Se mantienen: las mismas tarjetas, el tope de 12 por día y el orden, privacidad, multi-local, hora CR, accesibilidad
(patrón ARIA «feed»), sin esquema y sagrados intactos. Pedidos: los de §6 **por cada día** que se baja (el día de hoy al
abrir; los anteriores solo al llegar).

Ninguna de estas preguntas lleva firma para contestarse; D4-B, D4-C y D8-B/C sí la llevan para construirse.

## 10. Qué queda afuera

- Código, migraciones, Edge y cambios de permisos: nada de eso está en esta spec.
- Frases escritas por IA y cruces automáticos de causas («bajó porque llovió»).
- Notificaciones, envío programado y cualquier tabla de tarjetas (opción B de §6).
- Comentarios, reacciones o «visto» por tarjeta.
- Tarjetas con nombres de personas, ranking del equipo o competencias.
- Reemplazar «Resumen» del día (`/resumen`), «Semana» o el correo de cierre: siguen como están.
- Tarjetas de Caja, Bandeja, Club e Inventario: cuando esos módulos tengan un indicador estable, se suman al
  catálogo con la misma ficha de §2.
- Archivos sagrados: Pulso no los lee para calcular ni los toca (P7 muestra el pago ya guardado).
