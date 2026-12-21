# PASE-299 · El owner publica también las recetas que revisó él — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), después de
> la 298. Rama `claude/dueno-publica-recetas`. Decisión del dueño del 21-dic.

- **Pasa:** en `recetario_propuestas_publicar` (292), el freno «quien revisó no publica» deja afuera al owner. Sigue para el contador.
- **No cambia:** quién publica, lotes, «Deshacer», permisos ni otra función. Sin tablas, datos, Edge, caja (I5) ni sagrados.
- **Huella (md5 de prosrc):** antes `e9fc421e93cfaa0673556b3662069a8b` (prod, 21-dic) · después `43d71ad2fb1ab0feff7ddce4a8ba2cda`.
- **Prueba (Postgres 16 local, archivos reales):** «299-OK · pasaron 10 de 10». Mutación: sin el freno para nadie → cae el caso del
  contador. P2: no aplica (misma consulta).
- **Humo de después (solo lectura):** ledger 299 con una fila, la huella de «después» y «Supabase Preview» en success.
- **Vuelta atrás:** `scripts/sql/299_rollback.sql` como migración nueva (regla 10).
- **Bloque de números:** el 250–299 queda lleno; este PR abre `operacion4` (300–349).

## Firma y bitácora

Pendiente.
