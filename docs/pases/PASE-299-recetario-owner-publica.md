# PASE-299 · Publicar recetas: el owner también las que revisó él, y solo lo que se vio — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), después de
> la 298. Rama `claude/dueno-publica-recetas`. Decisión del dueño del 21-dic.

- **Pasa:** en `recetario_propuestas_publicar` (292), el freno «quien revisó no publica» deja afuera al owner. Sigue para el contador.
- **Pasa también:** publicar recibe qué se estaba viendo (`p_vistas`, opcional). Si el jefe reenvió la ficha después, esa responde
  `cambio_despues` y no se publica. Se saca la función de 5 argumentos y se crea la de 6, con los mismos permisos. Una app abierta de
  antes sigue publicando como hasta ahora.
- **No cambia:** quién publica, lotes, «Deshacer» ni otra función. Sin tablas, datos, Edge, caja (I5) ni sagrados.
- **Huella (md5 de prosrc):** antes `e9fc421e93cfaa0673556b3662069a8b` (prod, 21-dic) · después `d1cd83bf4c150209301948c3c6aaadad`.
- **Prueba (Postgres 16 local, archivos reales):** «299-OK · pasaron 14 de 14». Mutaciones: sin el freno para nadie, sin mirar lo
  visto y comparando al segundo → caen las tres. P2: no aplica (misma consulta).
- **Humo de después (solo lectura):** ledger 299 con una fila, la huella de «después» y «Supabase Preview» en success.
- **Vuelta atrás:** `scripts/sql/299_rollback.sql` como migración nueva (regla 10), junto con el revert del código: la pantalla nueva
  manda `p_vistas` y contra la función vieja no publica.
- **Bloque de números:** el 250–299 queda lleno; este PR abre `operacion4` (300–349).

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #610, merge `bbd4ad9` (09:04 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #610»; árbol idéntico al revisado (`0f7dc957`). Verificador independiente: listo. Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta.
