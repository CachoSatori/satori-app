# SPEC — Que el PoS suba cada cuenta al pagarse (30-nov-2026)

> **SPEC de investigación / decisión. Nada construido ni aplicado.** Requisito de Ventas «En vivo» Fase B (% durante
> el servicio). Todo lo medido es de solo lectura. Sin montos: solo conteos y horas.

## 0. Resumen
- **La cuenta ya sube al pagarse.** El agente la manda como factura `R` (cobrada, lote de caja abierto) en el ciclo
  siguiente al cobro: medido en vivo, **58 s en prod y 43 s en staging**.
- Lo que llega en dos tandas es el **cambio de estado `R` → `C`**, que el PoS hace al cerrar caja. La columna
  `ingested_at` se reescribe en cada relectura, y por eso mirando el pasado parece que todo entró junto.
- **No hay que tocar el agente, la Edge ni el esquema** para la Fase B. Lo que falta es de lectura: que «En vivo»
  cuente las `R` como cobradas a la hora y compare a la misma hora.
- Dos textos del código de `main` afirman lo contrario y hay que corregirlos en el PR de la Fase B (§6).

## 1. Qué guarda el PoS de cada cuenta
Fuente: `pos-bridge/` en `feat/pos-desglose` @ `14bd278` (`esquema.ts`, `consulta.ts`, `consultaAgente.ts`, `ciclo.ts`)
y `pos_ndf_tickets` de prod.

| Dato del PoS | Columna en `pos_ndf_tickets` | Qué es | Precisión |
|---|---|---|---|
| `FAC_Facturas.FechaRegistra` | `fecha_registra` | Alta de la factura = momento del cobro | Al segundo (0 filas con milisegundos; todas con segundos) |
| `FAC_Facturas.FechaCierra` | `fecha_cierra` | Cierre del lote de caja | Una sola estampa por lote: 2 por jornada |
| `FAC_Facturas.Estado` | `estado` | `R` cobrada con lote abierto · `C` lote cerrado · `X` anulada | — |
| `FAC_Pedidos.Estado` | (decide `pos_ndf_open`) | `R` mesa abierta · `F` facturada · `X` anulada | — |
| — | `ingested_at` | **Último** upsert de la fila, no la primera vez que se vio (082: `ingested_at = now()` en el conflicto) | — |

- **No existe una columna aparte de «hora de pago».** La hora de pago es `fecha_registra`: la factura nace al cobrar.
- **Sí distingue pagada de cerrada:** `R` = pagada, `C` = pagada y con la caja cerrada.
- Evidencia de que una `R` es una cuenta **cobrada** (las 2 `R` vivas de prod, 30-nov 13:26 CR): las dos traen medio
  de pago mayor que cero, consecutivo de comprobante electrónico, líneas (4 y 19) y `fecha_cierra` nula; su pedido ya
  no está en `pos_ndf_open` (las mesas abiertas bajaron de 3 a 2 en el mismo ciclo en que apareció la segunda).

## 2. Por qué hoy parece que sube en tanda
- El agente lee **dos** flujos de facturas por ciclo (`ciclo.ts`, desde `daa6333`, 10-sep):
  - `leerCerradas`: `Estado = 'C'` y `NumeroFactura > cursor`. Mueve el cursor. Cada `C` se lee **una vez**.
  - `leerProvisionales`: `Estado IN ('R','X')` de la ventana entera (36 h), **sin cursor, en cada ciclo**.
- El PoS deja la factura en `R` hasta el cierre de caja y ahí la pasa a `C`. El agente no filtra de más: lee lo que hay.
- Ritmo: un ciclo cada 75 s en operación (`POLL_OPERACION_MS`); en prod, polls a 13:23:01 y 13:24:17.

Medición en prod, últimos 7 días con jornada cerrada (22 al 29-nov, hora CR, Santa Teresa):

| Medida | Resultado |
|---|---|
| Facturas `C` / `X` / `R` | 300 / 55 / 1 (la `R` es de hoy, en servicio) |
| Lotes de cierre por jornada | 2 siempre (16 lotes en 8 jornadas) |
| Hora del cierre de la mañana | 15:56 a 16:21 |
| Hora del cierre de la noche | 21:53 a 00:28 |
| Cuentas por tanda de la mañana | 2 a 11 |
| Cuentas por tanda de la noche | 14 a 44 |
| Sellos de `ingested_at` distintos por tanda | 1 (todas las `C` del lote, el mismo instante) |
| `ingested_at` de las `C` respecto de `fecha_cierra` | 1 a 13 minutos después |
| Horas de `fecha_registra` que cubre una tanda | 1 a 7 horas distintas |
| `ingested_at` de las `X` | ~36 h después de registrarse = la última relectura antes de salir de la ventana |
| `R` más viejas que la ventana (huérfanas) | 0 en prod y 0 en staging |

Medición en vivo (30-nov): una factura registrada a las 13:23:19 ya estaba en prod a las 13:24:17 y en staging a las
13:24:02. En cada consulta siguiente su `ingested_at` valía la hora del último poll.

**Conclusión:** la tanda es del **estado** y del **sello**, no del dato. El comentario «el PoS no las manda hoy (0 en
60 días)» mide las `R` después del cierre, cuando ya son todas `C`.

### Qué pasa hoy con cada caso
| Caso | Comportamiento actual | ¿Cambio? |
|---|---|---|
| Reenvío del mismo lote | Upsert por `(local, numero_factura)`; las líneas se reemplazan enteras | No |
| `R` y `C` de la misma factura en un ciclo | Viaja solo la `C` (`ciclo.ts`) | No |
| `R` con número menor que el cursor | El cursor nunca pasa de la menor `R`; si pasó, rebobina | No |
| Cuenta cobrada que se anula | Viaja como `X` y pisa la `R` (o la `C`, dentro de las 36 h); «En vivo» la descarta | No |
| Cuenta cobrada que se reabre | No medido: la tabla guarda solo el último estado (§5, prueba P2) | Medir |
| Monto corregido en una `C` | No se relee (la `C` se lee una vez). Límite conocido, igual que hoy | No |
| `R` que sale de la ventana sin cerrar | Quedaría `R` para siempre. Hoy: 0 casos | Guarda en la lectura (§4) |

## 3. Opciones
| | A · Solo lectura (recomendada) | B · A + sello de primera vista | C · Tocar el agente |
|---|---|---|---|
| Qué es | «En vivo» cuenta las `R` como cobradas a su `fecha_registra` y compara a la misma hora | Lo de A, más una columna que guarda cuándo se vio la factura por primera vez | Bajar el intervalo o agregar una lectura propia de «recién pagadas» |
| Agente (PC del PoS) | Sin cambios | Sin cambios | Cambio de `.env` o de código, instalado a mano |
| `ingest-ndf` (Edge) | Sin cambios | Sin cambios | Sin cambios si es solo el intervalo |
| Esquema | Sin cambios | Migración (columna + función de ingesta de la 082) | Ninguno |
| Funciones de la 067 | Sin cambios | Sin cambios | Sin cambios |
| «En vivo» Fase A | Cambia la regla del % y los rótulos | Igual que A | Igual que A (la lectura hay que hacerla igual) |
| Costo | Un PR de front con pruebas | A + una migración con firma | Visita a la PC + carga extra al servidor del PoS |
| Riesgo | Bajo: no toca plata oficial ni la base | Medio: toca la función que escribe las ventas | Medio: ganar 30–40 s no cambia nada para un % |
| Firma | No (validación física, lo ve gerencia) | Sí (esquema) | Sí (prod del agente) |

**Recomendación: A ahora.** B solo si después de la prueba P2 hace falta auditar latencias o cambios de estado en
prod. C no: el dato ya llega en menos de dos ciclos.

### Impacto por pieza (opción A)
- **Agente:** ninguno. Staging @ `14bd278` y prod suben las `R` igual (misma factura, 15 s de diferencia).
- **`ingest-ndf`:** ninguno. Ya acepta `C`, `X` y `R` y pisa por número de factura.
- **067:** ninguno. `pos_ventas_tickets_rango` sigue en `estado = 'C'`; el personal no ve cuentas provisionales.
  «En vivo» es de gerencia y lee `pos_ndf_tickets` directo (`getTicketsJornada`), como hoy.
- **Venta oficial:** ninguno. Resumen, cierre, correo al contador y `DiaData` siguen solo con `C`.
- **Multi-local:** todo va con `local` (cursor, clave de idempotencia, lectura). Otro local con este PoS necesita
  solo su agente con su `LOCAL`. Con el PoS propio el estado «pagada» lo escribe la app; el contrato de lectura
  («cobrada a tal hora, todavía sin cierre de caja») es el mismo.

## 4. Contrato de lectura para la Fase B (opción A)
La pantalla y sus textos van en la spec de la Fase B. Acá, solo lo que el dato permite afirmar:
1. **Cobrado al momento** = neta de las `C` + neta de las `R` de la jornada, por `fecha_registra`. Misma neta por
   ticket que hoy (`netaPorTicket`).
2. **Comparación** = contra las jornadas comparables cortadas a la **hora actual** (ya no a la del último cierre).
   Es manzana con manzana: las comparables son `C` con la misma `fecha_registra` que tuvieron cuando eran `R`.
3. **El % se muestra en servicio** si hay algo cobrado y la lectura del PoS no está vieja (`feedViejo`). Deja de
   depender de que haya un cierre de caja o de que no queden mesas abiertas.
4. **Ritmo por hora** en servicio incluye las `R`.
5. **«Abierto ≈»** sigue aparte: es un estimado y nunca se suma.
6. **Rótulo honesto:** mientras haya `R`, el número dice que incluye cuentas cobradas con la caja todavía abierta.
7. **Guarda de huérfanas:** una `R` de una jornada ya cerrada no cuenta como cobrada; se avisa.
8. La jornada cerrada sigue siendo solo `C`.

## 5. Criterios de aceptación y plan de pruebas
**Antes de construir la Fase B** (agente de staging @ `14bd278`, sin instalar nada):

| # | Prueba | Dónde | Pasa si |
|---|---|---|---|
| P1 | Muestreo de un servicio de cena: cada 2–3 min, conteo de `R`, de `C` y de mesas abiertas | Prod y staging, solo `SELECT` | Las `R` suben durante el servicio y bajan a 0 después del cierre; las `C` suben lo mismo |
| P2 | Bitácora temporal de cambios de fila (estado y total, antes → después) durante 2 servicios | Solo staging; se borra al terminar | `R` → `C` con el mismo total en ≥ 99 % de las cuentas; se cuenta cuántas `R` → `X` y cuántas cambian de monto |
| P3 | Latencia de primera vista (primer sello de la bitácora − `fecha_registra`) | Staging, con P2 | p95 ≤ 150 s (dos ciclos) |
| P4 | Cuadre en el cierre: neta de `C` + `R` un ciclo antes del cierre = neta de `C` un ciclo después | Staging | Diferencia 0, salvo anuladas explicadas una por una |
| P5 | Prod y staging ven las mismas `R` a la misma hora | Los dos, solo `SELECT` | Mismo conteo, ± 1 ciclo |

**En el PR de la Fase B:**
- Funciones puras nuevas con prueba y mutación: cobrado al momento (`C` + `R`), regla del % en servicio, corte a la
  hora actual, guarda de huérfanas. Reloj fijo de noche en CR.
- La venta oficial no cambia: las pruebas de `armarDia` y `getDayStats` quedan idénticas y verdes.
- Sin diff en `pos-bridge/`, `supabase/` ni sagrados.
- Validación física del dueño en un servicio real: el cobrado de la pantalla sube dentro de los 2 minutos de cada
  cobro, y al cerrar caja el número no salta.

**Corte:** si P2 da más de 1 % de `R` que cambian de monto o se anulan, la Fase B muestra el % con el rótulo del
punto 6 y la decisión de mostrarlo vuelve al dueño con ese dato.

## 6. Correcciones de texto que salen de esta medición (van con la Fase B)
- `VentasEnVivo.tsx`: «el PoS no las manda hoy (0 en 60 días)». Sí las manda; a posteriori no quedan.
- `ventasEnVivoDatos.ts` (`ultimoCierreDeCaja`, `estadoComparacion`, `avisoSinVentas`): «el PoS sube lo cobrado en
  lote al cerrar caja». Lo que cambia al cerrar es el estado.
- `ventasEnVivoDatos.ts`: «`fecha_registra` no es la hora de cobro». Es el alta de la factura, que ocurre al cobrar.
- Rótulo «En curso · cuentas sin cerrar»: son cuentas **cobradas** con la caja abierta, no mesas abiertas.

## 7. Qué no se verificó
- El código del agente de prod: su commit no se puede traer del remoto ni tiene rama. Se verificó por
  comportamiento (las `R` aparecen en prod con la misma latencia que en staging).
- Si una `R` puede cambiar de monto o anularse antes del cierre, y cuántas veces: la tabla guarda solo el último
  estado. Es la prueba P2.
- De dónde salen las 55 `X` de la semana (ninguna trae total, medio de pago ni comprobante): no se sabe si alguna
  fue `R` antes.
- Latencia: 2 mediciones en un mediodía tranquilo. Falta una cena (P1, P3).
- Los 1 a 13 minutos entre `fecha_cierra` y la llegada de las `C`: no se sabe si el PoS tarda en cambiar el estado
  o si estampa la hora al empezar el cierre.
- Nada del PoS se leyó directo: solo lo que el agente ya subió.

## Decisiones del dueño (30-nov-2026)

- D1 · Fase B por el camino A: solo lectura, cuenta las `R` a su hora; sin tocar agente, Edge ni esquema · firmada por chat
- D2 · Antes de construir, medir P2 con bitácora temporal en staging durante 2 servicios (PR #404; medición el 1-dic ~16:35) · firmada por chat
- D3 · Si P2 da más de 1 % de `R` que cambian de monto o se anulan, el % se muestra igual, con rótulo que lo aclare · firmada por chat
