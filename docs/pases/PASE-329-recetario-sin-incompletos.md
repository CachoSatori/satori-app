# PASE-329 · Ninguna ficha publicada sin lo que lleva

**Firma del dueño requerida** (esquema: siete funciones internas nuevas y seis editadas). Rama `claude/plato-incompleto-base`. Entra por
**merge → Branching** (regla 1). Decisión del dueño del 28-dic: un plato incompleto no se publica por ningún camino.

sha256 de `329_recetario_sin_incompletos.sql`: `1383a79c2adc5a1c82349335d6fa98f7584026f3f610d160ecd735af0b29c200`

## Qué hace y qué no
- **Incompleta** = lleva otra ficha (una preparación, o un plato en un combo) para la que `_recetario_publicada_base` (292) da falso. Es la definición que ya usa la pantalla.
- **Publicar una versión:** la rechaza y dice qué falta; dueño, contador y encargado, base y variante de local. Con el turno de publicar (312) tomado.
- **Publicar en lote:** primero lo que las otras llevan, en cadena. La que no puede responde `falta_preparacion`; las demás siguen.
- **Deshacer un lote:** todo o nada, como en la 321. No deshace si otra ficha publicada quedaría sin lo que lleva, ni si volvería a valer una
  versión anterior incompleta. Si el jefe ya tiene otra revisión abierta de la ficha, queda esa y la del lote pasa a `descartada` (antes, 23505). `deshechos` cuenta solo las que volvieron a «Para publicar».
- **Importar fichas:** publica en orden y mira si lo que lleva quedó publicado de verdad. Si no, la deja «por completar».
- «Que vale» se mira en cada fecha en que empieza una versión, en la base y en cada local, no solo hoy.
- **Deshacer un lote de «Ligar lo que se vende»:** no retira la ficha que creó si otra publicada la lleva; esa fila queda, con el motivo `ficha_en_uso`.
- **Cambiar el tipo:** una ficha publicada que no dice cuánto rinde no pasa a preparación, y deshacer no hace volver una así.
- **Cambia una regla de la 312:** un combo con un plato sin publicar se publicaba (con el costo incompleto); ahora no.
- No escribe datos ni toca lo ya publicado. No toca `cash_movements` (I5), sagrados, permisos, stock ni Edge. Sin `pg_net`.
- **No cubre** un script que escriba directo en las tablas (`service_role`): los controles van en las funciones.

## Orden
Después de la 312 (#652) y la 321 (#687): la guarda se para si algún cuerpo no es el esperado. No depende de la 311, 322 ni 326; ninguna de
las migraciones 308 a 328 de otras ramas redefine estas seis funciones (28-dic). Los números entran en orden (R16): si la 322 a la 328 entran
después de la 329, se renumeran ellas; **si la 330 (o una mayor) entra antes, se renumera la 329**, y ahí se revisa de nuevo la guarda.

## Antes
1. **Staging, transacción descartada** (falta; se avisa antes de correrla): `scripts/sql/329_pruebas.py`, con la 309, la 312 y la 321 puestas. Incluye P2.
2. En PROD `yiczgdtirrkdvohdquzf`, solo lectura: ninguna fila `329` en el ledger y estos md5 de `prosrc`:

| Función | md5 antes | md5 después |
|---|---|---|
| `recetario_version_publicar` | `33670582b89651cb1bdc000ea94bf9ae` | `645ea701373accff3d469816d10b426d` |
| `recetario_importar_lote` | `79c26ee4bb43488512581416e3dd4287` | `29a717c0e424d27e4779ec441e1cf90a` |
| `recetario_propuestas_publicar` | `7007bb2c0cf011d4746aed26dee20ec1` | `ef494dfe90fe33f75727d384a305edfe` |
| `inv_receta_lote_deshacer` | `00c53e4a1e0ed13e90fea6e3ac65480b` | `8c73b73ef09ee23c038912a73e9c5cba` |
| `_inv_vinculos_lote_deshacer` | `56a3e5e7c6ca99a74a9b09b835d9c927` | `b15e733f9cd32b6b6ed94a071ae1afab` |
| `recetario_receta_guardar` | `21c4de8d431f3074da422f4b7022c0f1` | `0b10f75611e308c17a7d0597dd8eeb8d` |
| `_recetario_publicada_base` (no se toca) | `4dff4d7bfc6fe5bce128502e18c56dce` | igual |
| `_recetario_vigente` (no se toca) | `fec6bd041151ca5a0da3cc5b007847f1` | igual |
| `_recetario_unidad` (no se toca) | `918d79b6b6ad2f18e979408e5197a022` | igual |
| `_recetario_dias` (no se toca) | `01b826f33dbf239373b5e7468f948d3a` | igual |
| `_recetario_lugares` (no se toca) | `0e3e5b3bbf7ddc577251271d6119c511` | igual |
| `_recetario_turno_publicar` (no se toca) | `bed8789e327f1cbd09c54e84bdcc49b0` | igual |

3. Cuántas versiones publicadas hay (para comparar después).

## Después (solo lectura, salvo el paso 4)
1. Ledger: una fila `329` con su `name`; «Supabase Preview» en success.
2. Los md5 de «después». La misma cantidad de versiones publicadas.
3. Si el registro trae el aviso «329: ya había N fichas publicadas…», avisar al coordinador: no se tocan, pero hay que publicar lo que les falta.
4. Con la misma firma y turno de prod, actualizar las estadísticas (no cambia datos):
   `analyze public.inv_recetas, public.inv_receta_versiones, public.inv_receta_lineas, public.inv_receta_retiros, public.inv_receta_propuestas, public.inv_receta_lotes, public.inv_receta_importacion, public.inv_receta_local, public.inv_receta_insumos, public.inv_receta_pos;`
   Repetirlo después de importar o publicar muchas fichas juntas.

## Prueba (Postgres 16 local; nada en staging)
- `scripts/sql/329_pruebas.py`: 38 de 38 y 32 mutaciones que caen, sobre 309 + 312 + 321 y también con la 311, la 322 y la 326. Incluye 25 historias al
  azar de publicar, deshacer y publicar variantes y versiones de fecha futura: nunca queda una incompleta.
- `scripts/sql/329_concurrencia.py`, dos sesiones reales: 11 de 11, con tres mutaciones (sin el turno queda un plato incompleto).
- Las baterías anteriores con la 329 puesta: 248, los 17 casos del importador pasan. 298, 45 de 46, igual que sin la 329 (el que falta es su propia vuelta atrás). 321, 28 de 29: la historia al azar (Z02) publica platos cuyo componente se
  deshizo, y ahora se rechazan; salteando esos rechazos, 29 de 29. Su mutación m06 deja de morder, porque el lote ya sale en orden.
- **P2** (199 fichas, 82 con dos preparaciones, con sus borradores; varias corridas, máquina de 2 núcleos con otros procesos). Tope de la base: 8 s.

| | Con la 329 | Sin la 329 |
|---|---|---|
| Publicar las 199 en un lote | 2,8 a 5,5 s | 2,8 a 4,9 s |
| Deshacer ese lote | 0,8 a 1,3 s | 0,3 s |
| Importar 199 de una vez | 2,9 a 7,4 s | 3,7 a 8,5 s |
| Publicar una | 20 a 50 ms | 20 a 60 ms |

  Casi todo es mirar el árbol (321). Con las estadísticas de las tablas viejas (tablas que se creían vacías) el lote llegó a 9–11 s, y sin la 329 a 4,5–5,9:
  por eso el `analyze` de «Después». Si se corta, no se publica nada y la pantalla lo dice. Falta medirlo en staging.

## Criterios de parada
La guarda se para · «Supabase Preview» no queda en success · cambia la cantidad de versiones publicadas.

## Vuelta atrás
`scripts/sql/329_rollback.sql` como migración nueva (regla 10). Devuelve los seis cuerpos y lo comprueba; no toca datos. Va antes que las de la 321 y la
312. Queda solo el freno de la pantalla (#698).

## Firma y bitácora
Pendiente.
