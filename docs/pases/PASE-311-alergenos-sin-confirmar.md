# PASE-311 · Alérgenos: todo lo conocido y «consultar con cocina» — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1). Rama
> `claude/recetario-alergenos-confirmar`. La 308 (#634), la 309 (#648) y la 310 (#651) van antes: no depende de ellas, pero si la 311
> entra primero, esas tres se renumeran (R16). Decisión del dueño del 23-dic: la app muestra lo que se conoce y no da garantías.

- **Pasa:** dos tablas nuevas, cerradas (`inv_receta_alergenos_sumados`, `inv_receta_alergenos_revisados`), cuatro funciones para la app y cinco internas.
- **Pasa:** un disparador en `inv_receta_versiones`: una lista de alérgenos vacía se guarda en null.
- **No cambia:** ninguna función existente, publicar, importar, las fichas publicadas, permisos, caja (I5), stock ni sagrados.
- **Lecturas previas en prod (solo lectura):** ledger ≥ 307, y `select count(*) from inv_receta_versiones where alergenos = '{}'` = 0 (23-dic: 0). Si da más, esas
  filas quedan como están hasta que se guarden de nuevo; la pantalla las lee como nada cargado.
- **Prueba (Postgres 16 local; `scripts/sql/311_pruebas.py`):** «311-OK · pasaron 53 de 53», con 14 mutaciones que muerden y el rollback; también con la 309 y la
  312 puestas. **P2:** ver el PR.
- **Humo de después (solo lectura):** ledger 311 con una fila · las dos tablas vacías · fichas publicadas = las de antes · «Supabase Preview» en success.
- **Criterio de parada:** una ficha publicada menos que antes.
- **Vuelta atrás:** `scripts/sql/311_rollback.sql` como migración nueva (regla 10), con el revert del código. Lo sumado y lo revisado no se borra.

## Firma y bitácora

Pendiente.
