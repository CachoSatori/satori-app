# PASE-297 · Nadie asienta un importe llamando directo a la base — PLATA, CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1), después de
> la 296. Rama `claude/asientos-sin-llamada-directa`.

## Qué pasa y qué no

- **Pasa:** `post_accounting_entry` (042) pierde el EXECUTE de `authenticated` (y de `public` y `anon`, que ya no lo tenían). No
  pregunta el rol, así que cualquier sesión podía asentar un importe a mano.
- **No cambia:** los asientos automáticos. La llaman solo el trigger de caja `unif_on_cash_movement` y
  `complete_inventory_review`, las dos SECURITY DEFINER del mismo dueño. La migración lo comprueba y, si no, se para.
- Sin cuerpos, tablas, datos, pantallas, Edge, caja (I5) ni sagrados. La app no la llama.
- **En prod (21-dic, solo lectura):** los 10 asientos que hay son del tipo que deja la revisión de inventario; ninguno de otro tipo.

## Prueba (21-dic, Postgres 16 local con los archivos reales)

**«297-OK · pasaron 6 de 6»**: antes, una cuenta inactiva asienta a mano; después, 42501 para ella y para el owner; un movimiento
de caja operativo y una revisión de inventario dejan su asiento; el rollback devuelve lo de antes. **Mutación:** sin revocar a
`authenticated` → cae. **Guarda:** con una de las que la llaman sin SECURITY DEFINER, se para. P2: no aplica.

## Lectura previa y humo de después (solo lectura)

`has_function_privilege('authenticated', 'public.post_accounting_entry(date,text,numeric,text,uuid,text,text,numeric,uuid,text)',
'execute')`: antes true, después false · md5 de prosrc sin espacios `39e737076a0a7105459cd4b97f20bda4` sin cambio · ledger 297 con
una sola fila · «Supabase Preview» en success.

## Vuelta atrás

`scripts/sql/297_rollback.sql` como migración nueva (regla 10); reabre el asiento a mano.

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #608, merge `43f9bd5` (08:08 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #608», válida para el SHA que resultara de traer `main`; árbol idéntico al firmado (`ccbd2839`). Verificador independiente: listo. Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta.
