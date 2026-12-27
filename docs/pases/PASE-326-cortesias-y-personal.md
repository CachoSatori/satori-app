# PASE-326 · Recetario PR 12: cortesías y comida del personal

**Firma del dueño requerida** (tabla nueva, amplía lo que lee y escribe la tablet, lee costos). Rama `claude/cortesias-personal`, sobre la del #688.
Spec: `docs/specs/SPEC-recetario-consumo-por-producto.md` §2.10, §3.2 (N9), §3.3 (9 y 13), RC-14, casos 7 y 31 a 34, §5 fila 12. Decisiones: D-RC-7 y
D-RC-9. **Firma: pendiente.** Además, **validación física del dueño** con la tablet de Cocina (§5).

## 1 · Qué hace y qué no
- **Tabla** `inv_consumo_fuera_venta`: RLS sin políticas ni grants, sin plata, con candado (se anula, no se cambia ni se borra).
- **La tablet** (credencial + jefe vigente del área) o **gerencia** (su sesión): `inv_fuera_venta_jefe` (lee), `_anotar`, `_anular`, `_comida_nueva`. Sin plata.
- **Solo gerencia:** `inv_fuera_venta_costo`: los tres renglones, lo que no tiene costo, lo que no dice qué fue, los días sin anotar, las facturas sin cobrar y los códigos de cortesía con su ficha.
- **Decidido por el dueño el 27-dic** (no es la firma): los códigos genéricos se ligan cada uno a su ficha, con fecha; las facturas enteras sin cobrar son cortesía, no venta.
- **Edita las tres de la 322** (guarda md5): lo anotado suma a «debió gastarse» y sale el costo del área sin ello. Si el #688 cambia una, **se rehace la guarda**.
- Escribe además `inv_receta_categorias` («Comida del personal») e `inv_recetas` (una ficha vacía) cuando el jefe crea una comida nueva.
- **No** toca Caja ni `cash_movements` (I5), sagrados, `inv_movimientos`, conteos, `inv_consumo_real`, la ingesta ni Edge. Sin `pg_net` ni cron.
- Queda para el PR 13: el P&L y el **ajuste de un mes cerrado** (caso 34). Hoy la app no cierra meses: acá solo se marca lo que se anotó tarde.

## 2 · Cómo se cuenta una sola vez
| Fuente | Cuenta por | Hasta cuándo |
|---|---|---|
| PoS en ₡0 con un plato ligado | el PoS | siempre |
| Factura cerrada que no se cobró **entera** | el PoS, como cortesía y no como venta | siempre: si se cobra después, sigue como cortesía (el puente no la vuelve a traer) |
| PoS con un código de cortesía **ligado** a su ficha | el vínculo, solo, desde su fecha | lo de antes no toma costo; si alguien ya dijo qué fue, vale eso |
| PoS con el código genérico sin ligar | nada: «sin detalle», sigue en la diferencia | hasta que alguien dice qué fue |
| … con su detalle | el PoS (unidades de hoy) y la ficha del detalle | si la factura se anula, deja de contar |
| La app | la app: lo que no pasó por una cuenta | hasta que se anula |

- El detalle queda atado a **factura + código**, no al id de la línea: la ingesta (250) borra y vuelve a poner las líneas. Único en la base.
- El mismo plato el mismo día por las dos vías: la tablet pregunta antes; gerencia ve «posible repetido». Nunca se anula solo.
- **Dos tablets** (o una tablet y gerencia) con lo mismo del mismo turno y área: «posible repetido» en gerencia y en la tablet. Cuentan las dos hasta que alguien anula una.
- **«De anoche»:** el jefe lo dice al anotar o lo corrige después. Corregir anula la anterior y anota la nueva en la misma operación: o entran las dos cosas, o ninguna.

**Factura sin cobrar, una sola definición (`_pos_sin_cobrar`):** estado `C`, total 0 y ningún medio de pago, dólares ni cuenta por cobrar. Pagada a medias, con descuento o a
cuenta tiene total o medio de pago: es venta. Anulada (`X`): nada. Sin total: no se sabe, sigue como venta. Personas (`es_pax`), familias 6 y 20 y los códigos que no gastan, afuera. La cobertura no cambia.
**Si se cobra después, sigue como cortesía:** el puente solo trae números nuevos. Son 6 en 180 días; la pantalla dice que se avise al contador, para descontarla a mano. La diferencia no cambia.

**Códigos ligados:** «Consumo» → «Códigos de cortesía del PoS» → ficha y fecha (usa `inv_receta_pos_lote`, sin función nueva). Ventas, consumo y cobertura no cambian, ni ningún período anterior a la fecha (el vínculo de la familia 17 no entra por `lk`); en «Costos» la ficha puede aparecer con 0 vendidos.
**La migración no liga nada:** se hace después, cuando Cocina dé las fichas. Una línea ligada no se puede detallar a mano.

**«Hoy no hubo comida»:** una marca en la misma tabla (`sin_comida`, cantidad 0), una por día, que solo pone Cocina o gerencia. Anotar una comida la anula. Un día se sabe con comida anotada por **Cocina** o con la marca.

**La plata que no se sabe (RC-5, RC-12), una sola regla:** `_inv_monto(suma, falta)`. Si falta saber algo, el monto dice `al_menos`; si lo que se sabe suma cero, va null («—»).
Falta saber algo con una ficha sin terminar o sin publicar, una cortesía sin detalle, un producto que cambió de unidad o sin costo, o un día con venta sin comida del
personal anotada. El **costo del área** es firme solo si no falta nada; si no: `techo` («hasta»), `piso` («al menos», falta contar o costear un producto) o los dos («por ahora»).
Si lo apartado pasa lo gastado, va null con `pasado`, nunca negativo. Y mientras falte saber algo, cada producto **de esa área** es `parcial`: un «de más» no es firme ni va a «Para mirar». Lo que falta en la otra área solo toca los productos que llevan las dos
(`por_area`). La comida de un día es de Cocina; una cortesía sin detalle no dice de cuál es y va en las dos. El costo del área sí mira todo el local.

## 3 · Cómo vienen hoy las cortesías del PoS (prod, solo lectura, 27-dic, 180 días)
- **106 líneas con la familia de cortesías**, una por factura, casi todas de una unidad; 13 en diciembre. Son **4 códigos y ninguno está ligado**.
- **Distinto de lo que dice la spec:** los nombres de esos códigos sí nombran un postre o una entrada. Igual se tratan como genéricos: el código no tiene ficha y «Ligar» no los ofrece.
  Por eso «Decir qué fue» muestra el nombre del PoS y propone primero lo que se contestó la última vez. **Decidido:** se ligan una vez (§2).
  **Previo a ligar:** ninguno de los 4 tiene hoy una ficha de plato que elegir: las da Cocina. Ligado a una ficha sin publicar, cuenta como «sin costo todavía».
- Líneas en ₡0 con un plato de verdad: 28 en 180 días y ninguna en los últimos 30. Las otras de ₡0 son códigos que no gastan producto.
- **6 facturas enteras sin cobrar** (14 unidades): sus líneas traen monto. **Decidido: son cortesía.** `_pos_sin_cobrar` toma esas 6 y 9 más que no tienen ninguna línea cobrada, así que no cambian. (Hay 4 más de dueños: 2 se pagaron y 2 están en ₡0 y ya cuentan como cortesía.)
- Las fichas publicadas en prod son 26 y todas de reventa de Barra: al empezar, casi toda la comida va a salir «sin costo todavía».

## 4 · Las 10 anotaciones, a mano (ficticias: `326_pruebas.sql`, caso C01)
Un gramo de I3 = 230 000 ÷ 29 800 = ₡ 7,71812. Un ml de IJ = 3 000 ÷ 450. Un ml de IX = 18 000 ÷ 750 = ₡ 24. «Comida del día A» rinde 10: 1 000 g de I3 y 500 ml de IJ.

| # | Qué | Cuenta | ₡ | Renglón |
|---|---|---|---|---|
| 1 | Comida del día A × 14, personal | 1,4 × (7 718,12 + 3 333,33) | 15 472,04 | personal |
| 2 | Trago TA × 6, personal | 6 × 50 ml × 24 | 7 200 | personal (caso 33) |
| 3 | 3 unidades de V, personal | 3 × 800 | 2 400 | personal |
| 4 | Una ficha a la que le falta un producto | 100 g × 7,71812 | al menos 771,81 | personal (caso 32) |
| 5 | Trago TB × 2, cortesía | 2 × 45 ml × 24 | 2 160 | bebida |
| 6 | Plato T3 × 1, cortesía | 200 g × 7,71812 | 1 543,62 | comida |
| 7 | 1 botella de W, que ninguna ficha lleva | 1 000 | 1 000 | bebida |
| 8 | Una ficha sin publicar | no se sabe | — | bebida |
| 9 | Trago TA × 50, **anulada** | no cuenta | 0 | — |
| 10 | La genérica × 4 del PoS: «fue T3» | 4 × 1 543,62 | 6 174,50 | comida (caso 7) |

Más lo que el PoS marcó en ₡0 con su plato: 2 TB (2 160) y 1 T3 (1 543,62). **Personal 25 843,85 (al menos) · Cortesías comida 9 261,74 · Cortesías bebida 5 320 (al menos).**
Costo de Barra: 215 500 − (480 ml × 24 + 2 400 + 1 000) = **200 580, «por ahora»**: hay 2 fichas sin terminar, 6 días sin comida anotada y productos sin conteo. Diferencia de X: 7,5 − 5,8533 − 0,24 − 0,4 = 1,0067 botellas.

## 5 · Antes, después y humo (PROD, solo lectura)
**Antes:** ledger con `322` y sin `326` · `to_regclass('public.inv_consumo_fuera_venta')` nulo · `md5(prosrc)` de las tres de la 322 = los de la guarda.

**Después**
1. Ledger: 1 fila `326`, `cortesias_y_personal`.
2. `md5(prosrc)`: `_inv_teorico_nucleo` `7aac806e24ed81e3d5baf1a686209bea` · `inv_consumo_teorico` `5612d324e2a8c6564f70fe02d1126816` · `inv_consumo_producto`
   `78f63765b3e854809e4c82af1eb845c7` · `_inv_fuera_venta` `b9ed11aeeddb007288af3988dd24b4e7` · `inv_fuera_venta_costo` `66c69623d4958759c3499161500814c2` · `_inv_monto` `daddd32830deac539583dcd65a4e3ad3`.
   `_pos_sin_cobrar` `73d52ec68106051e75f99f131eed4efa` · `inv_fuera_venta_anotar` `93e4ad07b558bee17dc2c7c686a58568`.
3. `anon` ejecuta solo `inv_fuera_venta_jefe`, `_anotar`, `_anular` y `_comida_nueva`; la tabla, nadie.
4. Con el JWT del dueño en `begin read only … rollback`: `inv_fuera_venta_costo` del mes contesta en menos de 3 s; con el de cocina, 42501.
5. `inv_consumo_producto('santa-teresa', 'barra')`: antes = después, salvo los campos nuevos, `parcial` (ahora también si falta la comida o el detalle de una cortesía) y lo de una factura sin cobrar, que pasa de vendido a cortesía.

**Validación física (el dueño, tablet de Cocina):** inicio → «Comida del personal y cortesías» → una comida nueva → «Listo» → «Anular». Y una vez con el wifi apagado.

## 6 · Pruebas
- `python3 scripts/sql/326_pruebas.py` → **326-OK: 197 de 197 · 71 mutaciones muerden · rollback ok**, en Postgres 16 local, con la 322 puesta en la misma corrida y
  con la 322 de antes. Corre también los casos de la 322 con la 326 puesta: sin nada anotado, «Debió gastarse» da lo mismo (salvo A14, y que E03, E10 y A13 esperan un dato firme: ahí se dice antes que no hubo comida). **En staging no se corrió** (pedido
  del coordinador): va ahí, descartada, antes de la firma.
- Mutaciones de la fila 12: en la diferencia (n01, n02) · el costo del área sin restar (n03, n04) · una anulada (n05) · dos veces la misma genérica (n07) · costo a una
  sin detalle (n08) · un trago del personal a cortesías (n09) · un colón al aparato (n10). El resto: permisos, plazo, día, unidad, costo del día, porciones, doble conteo.
- **F03 recorre toda la plata** de las dos respuestas en 15 situaciones (nada anotado, todo completo, solo agua, cambio de unidad, sin publicar, incompleta, genérica, el PoS
  incompleto o sin ligar, las 10): cada cifra dice si le falta algo y ninguna es un ₡ 0 inventado (n37 a n46). Dos tablets: G01, G02. De anoche y corregir: G03 a G05.
- **Ronda 3:** facturas sin cobrar H01 a H03 (n51 a n56) · códigos ligados H04 a H08 (n57, n58, n60, n61) · «no hubo comida» H09, H10 (n62 a n65, n69) · costo del área H11 (n66, n67) · «de más» H12 (n68).
- **Ronda 4:** ligar no toca períodos de antes H13 (n70) · lo que falta en un área no tapa a la otra H14 (n71, n72) · la vuelta atrás se para con ligaduras H15.
- **Al azar:** 1 500 períodos contra un modelo aparte en Python (vendido, cortesía, personal, renglones, sin detalle, facturas, días), y en cada uno, antes y después de ligar los códigos desde el final del período, con fichas que nadie más lleva: 0 distintos; con una función rota a propósito, encuentra diferencias. La cola de la tablet, 4 000 recorridos con pedidos y respuestas perdidas (`colaFuera.test.ts`).
- A la vez, la marca y la comida del mismo día, seis conexiones, 40 vueltas: nunca quedan las dos.
- El costo por ficha se compara con `inv_receta_costos` (309), ficha por ficha, en tres fechas, y con 300 fichas (D16, P2b): 0 distintas.
- A la vez, seis conexiones: la misma genérica entra una sola vez; el mismo id, también.
- **P2** (el triple de prod en facturas, más 1 460 anotaciones y 300 genéricas; meta 3 000 ms): costo de un mes **0,6 s** · de 3 meses 1,5 a 2,1 s · la pantalla de la
  tablet 0,04 s · consumo de Cocina, una semana 0,6 s, 3 meses 0,9 a 1,9 s.
- Convive con la 316 (merma): las dos puestas, en ese orden.

## 7 · Parada y vuelta atrás
Si una lectura de «Antes» no coincide, no se mergea.

**Antes de volver atrás, deshacer las ligaduras de códigos de cortesía:** con la 322 sola, un código ligado mete su ficha en períodos de antes. El script se para solo si queda alguna y dice cuál y su
lote. Se deshace con `inv_receta_lote_deshacer(lote)` (hasta 30 días) o, si es más vieja, pasando el código a `no_gasta` desde la misma fecha con `inv_receta_pos_lote`.

Vuelta atrás: `scripts/sql/326_rollback.sql` devuelve las tres de la 322 (lo comprueba por md5) y saca las funciones. **La
tabla queda si tiene anotaciones** (sin acceso, con su candado). Más un PR que saca el `.sql`. La app sin la 326 no muestra el botón ni el panel; lo que una tablet tenga
sin mandar espera ahí. Las comidas creadas por los jefes quedan como fichas del Recetario.

## 8 · Bitácora
Pendiente.
