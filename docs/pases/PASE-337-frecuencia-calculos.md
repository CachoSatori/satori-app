# PASE-337 · Qué se cuenta y cada cuánto, parte 2: stock y consumo usan la regla — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/conteo-frecuencia-calculos`, con las pantallas en el mismo PR. **Orden: 332 (#719) → 336 (#723) → 337.** La guarda frena si falta alguna
> o si alguien cambió los cuerpos. Al mergear esas dos, este PR se pasa a `main`.

## Qué pasa y qué no

- **Al aplicarla no cambia ningún número:** sin filas en `inv_conteo_frecuencia`, stock y consumo contestan lo mismo, clave por clave. Empiezan a cambiar
  con la carga firmada de la lista o cuando el dueño o el contador fijan un producto.
- **Stock:** «no se cuenta» no tiene número (nunca 0, aunque haya un 0 guardado). Mensual: el conteo del día 1 más las compras, y la pantalla dice de cuándo es.
- **Consumo:** lo medido queda en `productos`; aparte, `se_gasta_al_comprar` y `no_tocaba`. Cada compra está en un solo grupo. «Parcial» y la cobertura miran solo lo medido.
- **No cambia:** guardar, anclas, cierre, correo, dudas y la tablet (partes 3 a 5: 338, 339 y una sin migración). **La tablet sigue pidiendo todo.** No escribe
  ningún dato. Sin caja (I5), pagos, sagrados, `pg_net` ni cron.
- **Hasta la parte 3:** un área sigue anclando solo con todos sus lugares completos. Si alguien deja vacío lo que no se cuenta, ese conteo queda a medias
  y el stock no arranca de él, como hoy.

## Cómo se decide

| Caso | Dónde va |
|---|---|
| Rige «no se cuenta» al final del período | Se gasta al comprar |
| Dejó de contarse en el medio | Se gasta al comprar; lo que había, aparte (`cambio_crc`, suma) |
| Empezó a contarse en el medio | Se gasta al comprar; lo que quedó contado, aparte (resta: lo gasta el período siguiente) |
| Empezó a contarse y ese día nadie lo contó | Falta, y el período es parcial |
| Mensual, período de día 1 a día 1 | Se mide |
| Mensual, otro período | No tocaba. Si lo contaron en las dos puntas igual, se mide |
| Vuelve a contarse y todavía no tiene número | Stock sin total: lo contado antes de la pausa no sirve de punto de partida |

Con números en las puntas, un período largo da lo mismo que la suma de sus partes (caso E07).

## La tablet sin señal (quedaba anotado en el PASE-332)

La app deja que una decisión rija el mismo día si el área no mandó nada. Si una tablet ya había contado ese lugar sin señal y lo manda después, **ese
conteo vale con la regla de antes** y la nueva empieza en la fecha siguiente. Se decide con la hora en que se contó (`contado_en`, hora del
servidor) contra la hora de la decisión. 
**Una sola regla** (`_inv_frecuencia_tramos`) dice qué decisión vale cada día: la última que ya empezó. De ahí leen `_inv_frecuencia`, stock, consumo, «Productos» y «Se compra y no
se cuenta» (`inv_conteo_frecuencias`), y lo heredan las partes 3 y 5. «Productos» muestra la fecha en que empieza de verdad.

**Para el script de la carga:** con fecha 28-dic y corrido otro día, deja sin efecto los ceros. Si alguna vez se corre **el mismo día** que su `desde`,
los lugares ya contados siguen con la regla de antes.

## Huellas

| Archivo | sha256 |
|---|---|
| `supabase/migrations/337_conteo_frecuencia_calculos.sql` | `63bf28376eb618f4af3cbd6152d2556dd15b4f30ed38a4e8c2ffeee1d38c6d62` |
| `scripts/sql/337_rollback.sql` | `ccc09d68732619c9349a7562b2fea4508f1c58d562da46e214b3a91d5a1829b4` |

| Función (md5 de prosrc sin espacios) | antes | después |
|---|---|---|
| `inv_stock` | `c780a5dc26f6bf50c242d3071dfb2833` (336) | `15fbd6ef681f954259c1ca94a0ec5825` |
| `inv_consumo_real` | `d629a42ea016dbf6e7f2c48e52d8c98f` (336) | `97170ecc4d1a20ccf560ec424b6216d7` |
| `_inv_frecuencia` | `cec2cb730722d6b2edadfe389228c131` (332) | `85bb7b702625b18914798e7973b513a5` |
| `_inv_toca` | `29bdfeb421de2133986c72d2946a5ab8` (332) | `8b13c7cf6d6f039de86024036706ac21` |
| `_inv_frecuencia_rige` · `_toca` · `_tramos` | no existen | `1cd46ad4d264b7457b83dd006ab97a9a` · `ddea82b44f5ea6f4ad8ce7fcab358570` · `ad7c36e9224a0573b8d9cd280d8830e3` |
| `inv_conteo_frecuencias` | `41bbfaedb73ceb0150ee1c7c33a80ef2` (332) | `206e4521337d9163d75fa9e4f57393b3` |

## Pruebas (29-dic)

- **Local, Postgres 16**, `python3 scripts/sql/337_pruebas.py | psql …`: **337-OK, 101 casos, caen las 36 mutaciones**, con rollback, en dos bases distintas (una con las
  tablas y cuerpos leídos de prod; otra armada desde las migraciones). 48 lecturas idénticas sin filas; las de volumen imitan el de prod (480 productos, 17 lugares, 26 semanas, 12 000 movimientos), con datos inventados.
- **P2, local, lo más lento de 12 lecturas (meta 3 s):** entre corridas, stock 34 a 89 ms antes y 38 a 119 ms con reglas; consumo 46 a 145 ms antes y 74 a 202 ms con reglas (los más altos, con la máquina ocupada).
- Con 36 decisiones por producto en 480 productos (local): leer «Productos» 0,11 s, fijar los 480 juntos 0,27 s.
- **Staging (Postgres 17.6, ledger 307), transacción descartada:** 16 lecturas, 0 distintas sin filas (sacando las seis claves que suma la 336); con 91 reglas, 53 productos marcados y ninguno con número.
  Tiene pocos datos (157 movimientos): 4 y 17 ms, no sirve como medida de volumen. Se comprobó después que no quedó nada.
- **Ronda 2:** varias decisiones del mismo producto, unas corridas por la tablet y otras no: 60 productos al azar por 54 días, tramos contra `_inv_frecuencia` y contra la regla escrita aparte (G11 a G15).
  Lo de staging y la 322 se corrió con la versión anterior de las internas; `inv_stock` e `inv_consumo_real` no cambiaron desde entonces.
- **322 sobre la 337** (309, 312 y 321 antes; sin filas): 322-OK, 109 de 109.

## Para la parte 4

En el detalle de un lugar («Ver conteos»), un «Contado 0» de un producto que no se cuenta sale sin marca, y su columna «Consumo» usa ese 0. Ninguna de las lecturas
de esa pantalla trae la frecuencia: hace falta sumar una.

## Qué ajustar cuando se junte con la 322 (#688)

La 322 llama a `inv_consumo_real` y no la reemplaza: las dos entran en cualquier orden y sin reglas no cambia nada. Con reglas, y **antes de cargar la lista** si la 322 ya está:

1. **Compras del detalle:** `inv_consumo_producto` las lista por día (`coalesce(día de recibido_en, fecha)` entre A y B). Tiene que usar la regla de la 336: con hora, contra la hora del
   conteo; y si en esa fecha el producto no se contaba, contra las 00:00.
2. **Productos que faltan en `fr`:** lee solo `productos`. Un «no se cuenta» o «no tocaba» ya no viene ahí: el grupo queda sin número (bien), pero dice «sin lugar de conteo» y además lee la
   otra área de más. Hay que sumar a `fr` los `detalle` de `se_gasta_al_comprar` y `no_tocaba`, con `se_gasto` null y su motivo.
3. **«Debió gastarse»:** comparar solo con lo medido en ese período. Lo que no se cuenta, contra sus compras y solo en períodos de un mes.
4. **Pantalla:** choca en `ConsumoArea.tsx`, `consumoLogica.ts`, `revisionLogica.ts`, `InvRevisionConteos.tsx`, `conteo.css`, dos pruebas, la guía, INVENTARIO y el registro. Lo propio vive en `ConsumoAparte.tsx` y `aparteLogica.ts`:
   al unir, dejar `<ConsumoAparte>` debajo del total y «(contado)» en el rótulo.

## Lectura antes y después (solo lectura)

```sql
begin read only;
select max(version) from supabase_migrations.schema_migrations;
select proname, md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('inv_stock', 'inv_consumo_real', '_inv_frecuencia', '_inv_toca', '_inv_frecuencia_rige', '_inv_frecuencia_toca', '_inv_frecuencia_tramos', 'inv_conteo_frecuencias') order by 1;
select count(*) from public.inv_conteo_frecuencia;   -- si es 0, «Stock» y «Consumo» tienen que verse igual que antes
rollback;
```

## Criterios de parada

Guarda que no coincide · sin filas, cualquier número distinto en «Stock» o «Consumo» · un «no se cuenta» con número · «Consumo» en más de 3 s.

## Vuelta atrás

`scripts/sql/337_rollback.sql`, como migración nueva (regla 10): vuelve a los cuerpos de la 336 y la 332. No hay datos que devolver; las frecuencias quedan
guardadas sin usarse y los mensuales sin contar vuelven a salir como falta. Va antes que la de la 336 y la 332. La app nueva sin la 337 muestra lo de siempre.

## Firma y bitácora

| Fecha y hora (CR) | Quién | Qué | Resultado |
|---|---|---|---|
| | | | |
