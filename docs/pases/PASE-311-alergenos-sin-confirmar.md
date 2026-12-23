# PASE-311 · Alérgenos: «sin confirmar» no es «no tiene» — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/recetario-alergenos-confirmar`. La 308 (#634), la 309 (#648) y la 310 (#651) van antes: no depende de ellas, pero si la 311
> entra primero, esas tres se renumeran (R16).

- **Pasa:** dos columnas en `inv_receta_insumos` (quién confirmó y cuándo). Las dos nulas = sin confirmar. **Todo lo que existe arranca sin
  confirmar** y conserva los alérgenos que tenga cargados. La marca se cae sola si cambia la lista o el nombre.
- **Pasa:** tabla nueva `inv_receta_alergenos_declaraciones` (sin acceso directo). Una ficha publicada dice «ninguno», o qué contiene, **solo si el
  owner lo declaró para esa versión** viendo pasos y notas. Se cae sola si cambia algo de adentro, o si un borrador, una variante o algo que
  envió el jefe suma un alérgeno o una duda.
- **Pasa:** publicar una ficha que declara su lista frena (P0311) si falta confirmar algo de lo que lleva, o si dice «ninguno» y el texto nombra uno.
  Las que van «por confirmar» se publican como hasta ahora. Importar de Drive no confirma: la ficha queda en borrador.
- **Pasa:** los alérgenos que se derivan de una preparación salen de lo que vale, no de una versión deshecha.
- **No cambia:** las fichas ya publicadas (siguen publicadas y dicen «falta confirmar»), permisos, lotes, «Deshacer», caja (I5), stock ni sagrados.
- **Huellas (md5 de prosrc), antes** (prod y staging, 23-dic) → **después:**

| Función | Antes | Después |
|---|---|---|
| `_recetario_insumo_cambio` | `60347f4be1e60b6a2f9bb6f13cc68b49` | `33e8075d7237dfe00a102d448ae96580` |
| `recetario_version_publicar` | `33670582b89651cb1bdc000ea94bf9ae` | `da11dd69f124592b2a4dba19359032be` |
| `recetario_importar_lote` | `79c26ee4bb43488512581416e3dd4287` | `8b5983a1a0f8abe6af9fd26c5d2aca09` |
| `_recetario_alergenos_derivados` | `e72e7d9901cc8df2d47c4608fb2c1722` | `364964fefa5b84a106dab1bd2b8e9976` |

- **Lecturas previas en prod (solo lectura):** ledger ≥ 307 y las cuatro huellas de «antes». Otra huella = otra migración
  entró primero: la guarda frena sola; se rehacen la guarda y la vuelta atrás, y se vuelve a firmar.
- **Prueba (Postgres 16 local, archivos reales; `scripts/sql/311_pruebas.py`):** «311-OK · pasaron 118 de 118», con 29 mutaciones que muerden y el
  rollback. **P2:** staging (PG 17, transacción descartada), 397 fichas con textos: 1118 ms para leer todas (meta 1500), 263 ms una. Local, con
  toda la pantalla: 492 a 660 ms; publicar, 3 a 4 ms.
- **Humo de después (solo lectura):** ledger 311 con una fila · cuatro huellas de «después» · `select count(*) from inv_receta_insumos where
  alergenos_revisado_en is null` = todos · fichas publicadas = las de antes · «Supabase Preview» en success.
- **Criterio de parada:** cualquier huella distinta, o una ficha publicada menos que antes.
- **Vuelta atrás:** `scripts/sql/311_rollback.sql` como migración nueva (regla 10), con el revert del código. Se pierde la marca de
  confirmado (queda en `inv_receta_insumo_cambios`; lo declarado queda en su tabla, cerrada) y vacío vuelve a leerse «ninguno».

## Firma y bitácora

Pendiente.
