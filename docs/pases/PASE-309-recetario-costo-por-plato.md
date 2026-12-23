# PASE-309 · Recetario PR 9: costo por plato

**Firma del dueño requerida** (lee costos y precios). Rama `claude/recetario-pr9-costos`. Spec:
`docs/specs/SPEC-recetario-consumo-por-producto.md` §2.6, §3.3 a §3.7, §4 y §5 fila 9. **Firma: pendiente.**

## Qué hace y qué no
- Tres funciones nuevas, de solo lectura (`stable`). **No reemplaza ninguna función, no crea tablas y no guarda plata.**
  - `inv_receta_costos(local, fecha = hoy, receta = null)`: lo que se vende con su precio cobrado, costo, % y margen; qué
    falta, qué subió y qué parte de la venta tiene costo confiable. Con `receta`, además, línea por línea de dónde sale.
  - `_inv_costos_a_fecha(local, fecha, productos)`: interna. La regla de `inv_costos` (promedio de 90 días → última compra →
    a mano) con lo comprado **hasta un día**. La va a usar también el PR 10.
  - `_recetario_dudas(versión)`: interna. Lo que el jefe («No sé») o la importación dejaron sin contestar en esa versión.
- Pantalla: Recetario → «💰 Costos» (dueño, contador y manager de su local). Guía 6.17, Tarea 12.
- **No** toca Caja ni `cash_movements` (I5), sagrados, `inv_costos`, `inv_movimientos`, `inv_stock` ni Edge. Sin `pg_net`.
- **No depende de la 308** (#634): probada entrando antes y después. Si entra después de una de número mayor, se renumera (R16).

## Las 10 fichas, a mano (ficticias)
Para el verificador: recalculá con lápiz y compará con la función. La aceptación es 1 % o menos. Es la siembra de
`scripts/sql/309_pruebas.sql`, así que la función da estos números en cualquier base (transacción descartada).

**Lo que se compra** (₡ sin IVA; «hace N» = días antes de hoy)

| Producto | Trae | Compras | Costo de hoy | Se aprovecha | 1 unidad limpia cuesta |
|---|---|---|---|---|---|
| P1 | 1 000 g | 10 a 7 000 (hace 60) · 10 a 9 000 (hace 10) | (70 000 + 90 000) ÷ 20 = 8 000 | 100 % | **8 /g** |
| P2 | 750 ml | 4 a 2 625 (hace 50) · 4 a 2 625 (hace 20) | 2 625 | 100 % | **3,5 /ml** |
| P3 | 1 000 g | 30 a 6 000 (hace 40) | 6 000 | 76 % | (junto con P3B) |
| P3B | 1 000 g | 10 a 5 000 (hace 40) | 5 000 | 70 % | 230 000 ÷ (30 × 760 + 10 × 700) = **7,71812 /g** |
| P4 | 1 000 g | 5 a 32 000 (hace 45) | 32 000 | 80 % | 32 000 ÷ 800 = **40 /g** |
| P5 | 1 litro (pesa 1 030 g) | 6 a 4 120 (hace 35) | 4 120 | 100 % | 4 120 ÷ 1 030 = **4 /g** |
| P6 | 1 unidad | ninguna; ₡700 a mano | 700 (estimado) | 100 % | **700 /ud** |
| P7 | 1 000 g | 5 a 2 000 (hace 120) | 2 000 (última; estimado) | 100 % | **2 /g** |

Ingredientes: I1 ← P1 · I2 ← P2 · I3 ← P3 y P3B · I4 ← P4 · I5 ← P5 · I6 ← P6 · I7 ← P7 · IA = agua (no se compra: ₡0).

**Las preparaciones**

| Prep. | Lleva | Rinde | Tanda | Sale a |
|---|---|---|---|---|
| Q | 400 g de I5 | 500 g | 400 × 4 = 1 600 | 3,20 /g |
| P | 600 g de I3 + 30 g de Q | 900 g | 4 630,87 + 96 = 4 726,87 | 5,25208 /g |
| R | 500 ml de I2 + 500 ml de agua | 1 litro | 1 750 + 0 = 1 750 | 1,75 /ml |
| S | 500 g de I3 | 10 porciones | 3 859,06 | 385,906 /porción |
| N4 → N1 | N4: 100 g de I1. N3: 50 g de N4. N2: 50 g de N3. N1: 50 g de N2 | 100 g cada una | 800 · 400 · 200 · 100 | N1: 1 /g |

**Los platos**

| Ficha | Lleva | Cuenta | Costo | Precio | % |
|---|---|---|---|---|---|
| F01 | 120 g I1 · 30 ml I2 · 40 g P · 15 g I4 · I6 a gusto | 960 + 105 + 210,08 + 600 | **1 875,08** | 6 500 | 28,8 |
| F02 | 1,5 oz I2 · 100 ml agua · 1 dash I2 | 45 ml × 3,5 (la onza de receta son 30 ml) | **157,50** | 3 500 | 4,5 |
| F03 | 200 g I3 | 200 × 7,71812 | **1 543,62** | 5 000 | 30,9 |
| F04 | 100 g I7 · 1 ud I6 | 200 + 700 (estimado) | **900,00** | 4 000 | 22,5 |
| F05 | 1 ud I6 (se vende tal cual) | 700 (estimado) | **700,00** | 1 800 | 38,9 |
| F06 | 1 kg I1; rinde 8 porciones | 8 000 ÷ 8 | **1 000,00** | 3 000 | 33,3 |
| F07 | 2 cucharadas R · 50 g I1 | 30 ml × 1,75 + 400 | **452,50** | 3 000 | 15,1 |
| F08 | 0,25 kg I1 · 10 g I5 | 2 000 + 40 | **2 040,00** | 6 000 | 34,0 |
| F09 | 100 g N1 (4 niveles) | 100 × 1 | **100,00** | 1 000 | 10,0 |
| F10 | 2 porciones S · 3 ud I6 | 771,81 + 2 100 | **2 871,81** | 9 000 | 31,9 |

F06 está en tres códigos: 1 porción (₡1 000), media (₡500) y dos (₡2 000). **Suba:** hace 30 días P1 costaba 7 000 (la compra
a 9 000 no existía): F01 era 1 755,08 → +120 y +6,8 %, «subió». **Las tres cuentas** (esta, la función y el motor de recetas en
TypeScript) dan lo mismo: `309_pruebas.sql` A01–A10 y `costosLogica.test.ts`, con 0,01 % de tolerancia.

**Falta el juez de la spec:** el contador, con 10 fichas reales. Hoy no se puede: en prod casi no hay fichas publicadas ni ligadas.

## Cuándo un costo queda incompleto aunque todas las líneas tengan costo
| Motivo | Regla | Casos |
|---|---|---|
| `duda_del_jefe` | El «No sé» sale de las líneas y queda en la propuesta que publicó esa versión. Frena a la ficha y a todo lo que la lleva | H01, H02, H14 |
| … en una versión posterior | Se hereda por `sobre_version` (o la anterior). Se da por contestada si la nueva trae al menos un ingrediente o preparación nuevos por duda; repetir «así lo hacemos» o cambiar una cantidad no la contesta | H03, H04, H05, H06 |
| `lineas_sin_cargar` | Lo que la importación dejó afuera, incluido el combo que lleva otro plato (§4 caso 17), con la misma regla. No cuentan las notas `adoptada`, `identidad_*` ni `alergeno_desconocido` | H07 a H10 |
| Versión sin propuesta (a mano por gerencia o «se vende tal cual») | No hay a quién preguntarle: sin dudas | F01 a F13 |
| `nada_se_costea` | Ninguna línea tiene cantidad costeable. Lo que «no se compra» sí vale ₡0 | H11, H12 |
| `sin_porciones` | Solo «porción» divide. Un plato sin rinde escrito es **una** porción y la pantalla lo dice. «ud», «hoja», g o ml: incompleto, «¿cuántas porciones salen?» | H13, VP |
| `costo_a_mano_posterior` | La base guarda solo el último costo a mano y cuándo se cargó. Antes de esa fecha no se sabe | D06, D10 |

**Límites conocidos:** (1) «trae algo nuevo» no prueba que sea justo lo que faltaba; (2) una versión escrita a mano por gerencia no hereda
dudas; (3) `recetario_jefe_fichas` (292) no le vuelve a mostrar al jefe las dudas de una versión ya publicada: para contestarlas tiene que
saber que existen. Arreglarlo es otro PR.

## Para otros PR (acá no se toca)
- **Salud, `inv_recetas_salud` (298)** tiene los mismos huecos. Cambio: en el CTE `prob`, sumar por nodo con versión (a) una fila por
  duda de `_recetario_dudas(ver)`, (b) `nada_se_costea` si ninguna línea tiene `base`, y (c) `sin_porciones` en la ficha que se vende si su
  rinde no es «porción» ni está vacío (o es una preparación sin rinde en porciones). (a) y (b) valen también dentro de una preparación; (c) solo en la
  raíz. Hace falta un grupo nuevo en la pantalla. Con eso, `con_costo_confiable` da igual que acá y B20 pasa a ser una igualdad.
- **PR 10:** `inv_consumo_real` usa el costo a mano de hoy aun en períodos anteriores a su carga. `_inv_costos_a_fecha` no: devuelve
  nulo y `manual_posterior = true`. El PR 10 tiene que mostrar ese hueco; el historial del costo a mano necesitaría una tabla nueva.

## Antes (solo lectura en PROD)
1. Ledger ≥ `307`; ninguna fila `309`.
2. `to_regprocedure('public._recetario_dudas(uuid)')`, `to_regprocedure('public.inv_receta_costos(text,date,uuid)')` y `to_regprocedure('public._inv_costos_a_fecha(text,date,uuid[])')`: nulos.
3. Huellas de lo que la 309 **usa** (no lo cambia): si alguna no coincide, volver a correr la batería antes de firmar.
   ```sql
   select proname, md5(prosrc) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('_recetario_vigente',
    '_recetario_unidad', '_inv_insumo_vinculos', '_inv_vinculo_factor', '_inv_costo_base', '_fe_puede_local', 'inv_costos') order by 1;
   ```
   Esperado: `_fe_puede_local` 0f40f9ba… · `_inv_costo_base` d8ad2bdd… · `_inv_insumo_vinculos` 66e52dc6… · `_inv_vinculo_factor`
   c2791207… · `_recetario_unidad` 918d79b6… · `_recetario_vigente` fec6bd04… · `inv_costos` 4ea99e7e….

## Después (solo lectura en PROD)
1. Ledger: 1 fila `309`, `recetario_costo_por_plato`.
2. `select proname, md5(prosrc), has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute') from pg_proc where proname in ('inv_receta_costos', '_inv_costos_a_fecha', '_recetario_dudas');`
   → `_inv_costos_a_fecha` `6e90712c914bfa0392ac6cdfc2b69464`, false, false · `_recetario_dudas` `a2ffa357210ab593afe09292bd0273f6`, false, false · `inv_receta_costos` `e13bfc4db0f4145470b2fcdfaff1e50c`, false, true.
3. El mismo SQL de «Antes» 3: igual.
4. Con el JWT del dueño en `begin read only … rollback`: `inv_receta_costos('santa-teresa')->'cobertura'` contesta en menos de 2 s; con el de cocina, 42501.

## Pruebas
- `python3 scripts/sql/309_pruebas.py` → **309-OK: 76 de 76 · 44 mutaciones muerden · rollback ok**, en local (PG 16) y en
  STAGING (PG 17, 23-dic, transacción descartada, versión final).
- Mutaciones de la fila 9: línea sin producto como cero (m01), onza a 29,57 (m02), sin «se aprovecha» (m03), cocina o salonero
  reciben algo (m04, m05). Además: otro local, sin pesar por lo comprado, sin dividir por el rinde, círculo, más de 4 niveles, sin
  publicar, sin rinde, otra medida, producto sin costo, sin conversión, retiro, porciones, cortesías en el precio, incompleto con
  total o margen, versión de hoy en una fecha pasada, umbrales de «subió», compras de después o a confirmar, y que cambie `inv_costos`.
  Ronda 2 (m31 a m44): dudas del jefe y de la importación (propias, heredadas, contestadas, dentro de una preparación, combo), nada que
  costear, agua a ₡0, rinde en unidades, costo a mano posterior y lo que bajó.
- **Contrato:** `_inv_costos_a_fecha` da lo mismo que `inv_costos` (hoy) y que el costo de `inv_consumo_real` (hace 30 días),
  producto por producto (D08, D09). Si alguien cambia una de las tres, la batería cae.
- **Permisos** con el JWT de cada rol: dueño, contador y manager del local, la misma respuesta; cocina, salonero, cajero, manager de
  otro local, manager con la cuenta inactiva y `anon`: 42501 y ningún otro dato.
- **P2** (STAGING, 300 fichas, 700 códigos, 6 000 compras y 15 000 facturas con 60 000 líneas): lista **1 830 ms** la primera y **805 ms**
  la segunda; detalle **555 ms**; `santa-teresa`, 1 084 ms. Meta: menos de 2 000: **cumple con poco margen en la primera**. En local,
  456 y 443 ms. La ronda 1 (sin dudas) daba 900 y 379 en staging; acá las 300 fichas tienen dudas, el peor caso. La primera versión daba 2 200 a 2 700 ms en
  staging y 250 en local: leía las compras una vez por producto. Respuesta: 521 KB con 742 filas.

## Dónde la spec y la base no coinciden (manda la base)
| Tema | Spec o pedido | Qué hace la 309 |
|---|---|---|
| Costo de referencia | Reusar `_inv_costo_referencia` | Esa función (218) es la **última compra de hoy**, para la guarda ×3: sin promedio ni fecha. Se usa la regla de `inv_costos` (§2.6), con fecha |
| Porciones | «porciones × costo de la ficha» | Si la ficha rinde 8 porciones, la tanda se divide por 8. La base guarda el rinde también en los platos |
| Se vende una preparación que rinde en g o ml | No lo dice | Incompleto: no se sabe cuánto es una porción. Salud (298) la da por confiable |
| Círculo o más de 4 niveles | La 246 no deja publicarlo | Si igual existiera, incompleto. Salud no lo mira |
| «Subió» | «el costo de hoy contra el de hace 30 días» | Misma ficha y mismos vínculos con los costos de entonces: así la suba es de precio y se sabe de qué producto. Si la ficha cambió, se avisa aparte |
| «N platos subieron» en el Inicio y en Salud | §2.6 | Afuera: habría que correr esta lectura (hasta 1,8 s) cada vez que gerencia abre la app. El campo de Salud sigue vacío |

## Criterios de parada
La guarda se para · el ledger no queda con 1 fila `309` · `anon` ejecuta algo · una huella de «Antes» 3 cambió → parar y avisar.

## Vuelta atrás
`scripts/sql/309_rollback.sql`: saca las tres funciones; no hay datos ni nada que restaurar. Con la 309 en el ledger de prod va como
migración nueva (regla 10). La pestaña dice «No se pudieron leer los costos» hasta volver la app; el resto del Recetario sigue igual.

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| 2026-12-23 | agente | Ronda 1: batería en STAGING, descartada: 58/58, 30 mutaciones | OK |
| 2026-12-23 09:29 | agente | Funciones puestas en STAGING sin fila en el ledger para recorrer la pantalla (manager, cocina, salonero) y sacadas con el rollback | OK: ledger 307, sin restos, las funciones vecinas con su huella |
| 2026-12-23 | agente | Ronda 2: batería en STAGING con el `.sql` final (`9a4ea0ae…`), descartada: 76/76, 44 mutaciones | OK: ledger 307, sin las tres funciones, sin restos |
