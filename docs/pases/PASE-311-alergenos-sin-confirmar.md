# PASE-311 · Alérgenos: «sin confirmar» no es «no tiene» — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/recetario-alergenos-confirmar`. La 308 (#634), la 309 (#648) y la 310 (#651) van antes: no depende de ellas, pero si la 311
> entra primero, esas tres se renumeran (R16).

- **Pasa:** dos columnas en `inv_receta_insumos` (quién confirmó y cuándo). Las dos nulas = sin confirmar. **Todo lo que existe arranca sin
  confirmar** y conserva los alérgenos que tenga cargados.
- **Pasa:** la marca se cae sola si cambia la lista o el nombre. Confirma solo el owner, que es quien hoy cambia un ingrediente del glosario.
- **Pasa:** publicar una ficha que declara su lista de alérgenos frena (P0311) si falta confirmar algo de lo que lleva, en cualquier nivel.
  Las que van «por confirmar» se publican como hasta ahora. Importar de Drive no confirma: la ficha queda en borrador.
- **Pasa:** los alérgenos que se derivan de una preparación salen de la versión que vale (y de las que empiezan después), no de una deshecha. Una
  ficha publicada se lee siempre con los ingredientes de ahora: si uno cambia, dice «falta confirmar» y lo nuevo, sin publicarla otra vez.
- **No cambia:** las fichas ya publicadas (siguen publicadas y dicen «falta confirmar»), permisos, lotes, «Deshacer», caja (I5), stock ni sagrados.
- **Huellas (md5 de prosrc), antes** (prod y staging, 23-dic): `_recetario_insumo_cambio` `60347f4be1e60b6a2f9bb6f13cc68b49` ·
  `recetario_version_publicar` `33670582b89651cb1bdc000ea94bf9ae` · `recetario_importar_lote` `79c26ee4bb43488512581416e3dd4287` ·
  `_recetario_alergenos_derivados` `e72e7d9901cc8df2d47c4608fb2c1722`.
  **Después:** `33e8075d7237dfe00a102d448ae96580` · `ed1a04b51e44c5f4dc208a03d1ca5d1a` · `9e7ff9a453aaa455c212dd13411f34ce` ·
  `aa56d35dde3cdb04e26bf08eb1408999`.
- **Lecturas previas en prod (solo lectura):** ledger ≥ 307 y las cuatro huellas de «antes». Otra huella = la 312 (plato dentro de plato) u otra
  entró primero: la guarda frena sola; se rehacen la guarda y la vuelta atrás, y se vuelve a firmar.
- **Prueba (Postgres 16 local, archivos reales; `scripts/sql/311_pruebas.py`):** «311-OK · pasaron 70 de 70», con 17 mutaciones que muerden y el
  rollback. **P2** con más volumen que prod (240 ingredientes, 218 fichas, ~1100 líneas, preparaciones hasta 4 niveles): leer la pantalla
  ~150 ms (meta 1500), publicar 2 ms (meta 300). En staging (PG 17, 23-dic): con 369 ingredientes y 397 fichas, 489 ms; los dos cuerpos
  editados dan las huellas de «después»; «ninguno» sin confirmar da P0311 y confirmado publica (transacción descartada).
- **Humo de después (solo lectura):** ledger 311 con una fila · cuatro huellas de «después» · `select count(*) from inv_receta_insumos where
  alergenos_revisado_en is null` = todos · fichas publicadas = las de antes · «Supabase Preview» en success.
- **Criterio de parada:** cualquier huella distinta, o una ficha publicada menos que antes.
- **Vuelta atrás:** `scripts/sql/311_rollback.sql` como migración nueva (regla 10), con el revert del código. Se pierde la marca de
  confirmado (queda en `inv_receta_insumo_cambios`) y vacío vuelve a leerse «ninguno».

## Firma y bitácora

Pendiente.
