# PASE-322 · Recetario PR 10: debió gastarse y diferencia

**Firma del dueño requerida** (lee costos y ventas). Rama `claude/recetario-debio-gastarse`. Spec:
`docs/specs/SPEC-recetario-consumo-por-producto.md` §2.7, §3.2 a §3.7, §4 y §5 fila 10. **Firma: pendiente.**

## Qué hace y qué no
- **Tres funciones de solo lectura** (`stable`). No reemplaza ninguna, no crea tablas y no escribe nada.
  - `_inv_teorico_nucleo(local, desde, hasta)`: interna. Lo vendido abierto hasta ingredientes, con la ficha, el vínculo y el producto que
    valían cada día; la cobertura por rubro; lo que no se pudo.
  - `inv_consumo_teorico(local, desde, hasta)`: por ingrediente, lo vendido y las cortesías; sin decidir, incompletos y cortesías sin detalle.
  - `inv_consumo_producto(local, área, desde, hasta, producto)`: todo lo de `inv_consumo_real`, igual, más debió gastarse, diferencia, margen,
    coberturas, `reparto` (a dónde va cada colón de lo gastado: suma justo el total) y «esperado». Con `producto`, de dónde sale.
- Pantalla: «🗂 Ver conteos» → «Consumo», y «Esperado» en la revisión de un lugar. Guía 6.16, Tareas 6 y 7 bis.
- **No** toca Caja ni `cash_movements` (I5), sagrados, `inv_movimientos`, `inv_stock`, `inv_consumo_real` ni Edge. Sin `pg_net`.
- **Va después de la 309 (#648) y la 312 (#652)**: la guarda se para si falta alguna. La rama está apilada sobre la **321 (#687)** y usa su
  misma regla de porciones; no la necesita para correr. Si entra otra de número mayor antes, se renumera (R16).

## La semana, a mano (ficticia: la siembra de `322_pruebas.sql`)
A es el primer conteo y B, siete días después. Entra lo del día A y no lo del día B.

| Producto | Había + entró − quedó | Se gastó | Lo vendido | Cortesías | Diferencia | ₡ |
|---|---|---|---|---|---|---|
| X, botella 750 ml, 2 lugares | 12,5 + 6 − 11 | 7,5 | 41 × 50 + 30 × 45 + 11 × 90 = 4 390 ml = 5,8533 | 2 × 45 ml = 0,12 | **+1,5267** | × 18 000 = 27 480 |
| V, unidad | 48 + 24 − 30 | 42 | 45 | 0 | **−3** | × 800 = −2 400 |
| Y, botella 750 ml | 8 + 0 − 5,5 | 2,5 | 12 × 150 ml = 2,4 | 0 | **+0,1** (medible) | × 11 000 = 1 100 |
| I3 ← P3 (76 %) y P3B (70 %) | (20 − 11) y (10 − 7) | 9 × 760 + 3 × 700 = 8 940 g | 42 × 200 = 8 400 g | 200 g | **+340 g** (medible) | × 7,71812 = 2 624 |
| J, 1 kilo da 450 ml de IJ y 12,5 ud de IK | 20 − 10 | 10 | 3 000 ÷ 450 + 30 ÷ 12,5 = 9,0667 | 0 | **+0,9333** | × 3 000 = 2 800 |

La compra de X «a confirmar» y la de V del día B no entran. **Margen de X:** 4 lecturas × un octavo = 0,5 botella.
**Total comparado de Barra (X, V, Y):** 196 100 − (167 760 + 2 160) = **26 180** (de más 28 580, de menos −2 400).
**Reparto:** comparado 196 100 + con ficha y sin comparar 15 000 + sin ficha 3 000 + no va en recetas 1 400 = 215 500, lo gastado. **Cobertura de bebida:** 14 300 ÷ 15 800 = 90,5 % → parcial.

## Un día, a mano: A+1 (casos D de la batería)
Vendido ese día: 20 TA · 10 TB · 1 TC · 5 BV · 4 TY · 12 T3 · 1 sin decidir.

| Ingrediente | Cuenta | Da |
|---|---|---|
| IX | 20 × 50 + 10 × 45 (1,5 onzas de 30 ml) + 1 × 90 | **1 540 ml** |
| IV | 5 × 1 | **5 ud** |
| IY | 4 × 150 | **600 ml** |
| I3 | 12 × 200 | **2 400 g** |
| Agua (no se compra) | 1 × 100 | **100 ml** |
| IJ | no se vendió | **0** |

**Falta el juez de la spec:** un verificador, con un día real. Hoy en prod hay fichas publicadas solo de reventa.

## Reglas que conviene tener a mano
| Regla | Caso |
|---|---|
| Cada venta usa la versión, el vínculo y el aprovechamiento de su día; retiros y correcciones, por `_recetario_vigente` | B03 a B08 |
| Sin decidir no descuenta y baja la cobertura. Incompleta descuenta lo que sabe y también la baja | B02, B10, B11, B16 |
| Un combo descuenta lo de sus platos una vez; el plato suelto, por su propio código | B09 |
| Una línea en porciones cuenta solo si la ficha de adentro rinde en porciones, sea del tipo que sea (regla de la 321) | B19 |
| Un día del período sin ninguna factura cargada: todo es parcial (totales, cada producto y «Esperado») | E08, E09 |
| Un producto que también usa una ficha de la otra área mira las dos coberturas | E10 |
| Un código que cambió de ficha: las unidades de cada una | F05 |
| `en_borrador`: un borrador (de la marca o de este local), solo o por una ficha que lleva adentro, usa un ingrediente ligado a ese producto. Solo ordena y rotula «Todavía no se sabe»: no cambia ninguna cuenta | E11, E12, E13 |
| `borradores_sin_ligar`: ingredientes de borradores sin producto. Mientras haya, «ningún borrador lo lleva» puede no ser cierto, y la pantalla lo avisa | E11 |
| Líneas en ₡0 con ficha: cortesía, de comida o bebida según el área de la ficha; fuera de la diferencia | A01, A14 |
| Los totales comparan los mismos productos de los dos lados; lo que ninguna ficha lleva va aparte | A11 |
| Un producto de un solo lugar: el mismo «se gastó» que la revisión | E01, E02 |
| Costo a la fecha del segundo conteo. Uno a mano cargado después no se usa: sin colones, y se dice | A09 |
| Un ingrediente que sale de productos de las dos áreas: el mismo número en las dos y fuera del total de cada una | E07 |

**Limitaciones conocidas**
- **PENDIENTE, a resolver antes de publicar fichas de Cocina.** La cuenta supone que se cuenta a la apertura. Si se cuenta de noche, la venta
  de ese día queda del lado equivocado (hallazgo 6 de la ronda 1; no se hizo).
- Un día que el local cierra cuenta como «sin ventas cargadas». En prod, los últimos 91 días tienen facturas todos.
- La comida del personal no se anota todavía (PR 12): queda dentro de la diferencia y la pantalla lo dice.
- Una preparación contada no se desarma (N7 no existe).
- «Podrían llevarlo» son todos los códigos sin ficha del rubro, no una adivinanza por producto.
- Un producto inactivo hoy deja incompletas sus fichas también en un período pasado (la base no guarda desde cuándo).
- Un producto con costo a mano posterior a B sigue mostrando «₡» de lo gastado (de `inv_consumo_real`), y la diferencia, sin colones.

## Antes (solo lectura en PROD)
1. Ledger con `309` y `312`; ninguna fila `322`.
2. `to_regprocedure` de las tres funciones: nulos.
3. `select proname, left(md5(prosrc), 8) from pg_proc where proname in ('inv_consumo_real','_inv_costos_a_fecha','_recetario_vigente','_recetario_dudas','_recetario_plato_de_baja','_inv_insumo_vinculos','_inv_vinculo_factor','pos_categoria_efectiva') order by 1;`
   → en la base local: `_inv_costos_a_fecha` 6e90712c · `_inv_insumo_vinculos` 66e52dc6 · `_inv_vinculo_factor` c2791207 · `_recetario_dudas` 5557085e ·
   `_recetario_plato_de_baja` 286d7967 · `_recetario_vigente` fec6bd04 · `inv_consumo_real` 2eb35252 · `pos_categoria_efectiva` 304cb843. Si
   alguna no coincide, se corre la batería de nuevo antes de firmar.

## Después (solo lectura en PROD)
1. Ledger: 1 fila `322`, `recetario_debio_gastarse`.
2. `md5(prosrc)`: `_inv_teorico_nucleo` `338be4abb8716975dda2efb9f1198e27` · `inv_consumo_producto` `e960803fcf2b5cdc8b5be7e042e6360d` ·
   `inv_consumo_teorico` `2b77bbe33fc0faad626df351f17eebbe`. `anon`: ninguna. `authenticated`: las dos públicas, la interna no.
3. Con el JWT del dueño en `begin read only … rollback`: `inv_consumo_producto('santa-teresa', 'barra')` contesta en menos de 3 s, y sus
   `productos` son los de `inv_consumo_real`. Con el de cocina, 42501.

## Pruebas
- `python3 scripts/sql/322_pruebas.py` → **322-OK: 109 de 109 · 45 mutaciones muerden · rollback ok**, en Postgres 16 local, sin la 321 y con la 321 (`26926ef2`) antes. **En staging no se
  corrió** (pedido del coordinador): hay que correrla ahí, descartada, antes de pedir la firma.
- Mutaciones de la fila 10: usar la versión de hoy (m01), ignorar el retiro (m02, m03), un total sin decir que es parcial (m07, m08, y en la
  pantalla). Además: vínculo de hoy, juego de productos, cobertura, cortesías, ventana y día UTC, combo doble, porciones, conversión, negativo,
  costo posterior, margen, plato de baja, «esperado», compartido, permisos, porción de algo que rinde en «ud», días sin ventas, unidades por
  ficha, reparto, de más y de menos, la otra área, y los borradores (publicada, de otro local, lo de adentro, lo que no se compra).
- **P2** (local: 3 meses, 300 fichas, 700 códigos, 450 productos contados, 16 000 compras y 31 tramos por cambios con fecha). Meta: menos de
  3 000 ms por llamada. Con las facturas de prod (2 880, 17 280 líneas) y con el triple da parecido, porque pesan más las fichas:
  **700 a 1 700 ms** con la máquina tranquila (CPU por llamada, 0,6 a 1,7 s). Con otros agentes ocupando los dos núcleos (carga 5 a 6)
  el reloj pasó la meta varias veces, hasta 3 654 ms, y ahí el caso P2b falla: es tiempo de espera, no de la función.
  **Ronda 2:** de 430 a 1 950 ms con carga 2,6; con carga cerca de 5, tres corridas dieron hasta 2 700, 3 070 (ahí P2b falla) y 1 590 ms con las facturas de prod.
  **Ronda 3:** de 340 a 1 930 ms. Ese juego de datos no tiene borradores: aparte, con 160 borradores que llevan otras fichas, no se notó (ver el PR).
- El núcleo lleva `enable_nestloop` y `enable_mergejoin` en `off` (precedente: la 207): sin eso, con los mismos datos, a veces tardaba 7 s.

## Criterios de parada y vuelta atrás
Si una lectura de «Antes» no coincide, no se mergea. Vuelta atrás: `scripts/sql/322_rollback.sql` (saca las tres funciones; no hay datos que
volver) y un PR que saca el `.sql`. La app, sin la 322, muestra «Consumo» como antes y lo dice.
