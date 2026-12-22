# PASE-295 · El owner aprueba y confirma lo que contó o mandó él — CON FIRMA

> **Firma del dueño con el SHA de cabeza del PR** y Gate verde de ese SHA. Entra por **merge → Branching** (regla 1).
> Decisión del dueño del 21-dic. Rama `claude/dueno-aprueba-su-conteo`.

## Qué pasa y qué no

- **Pasa:** `inv_conteo_aprobar` e `inv_conteo_confirmar_fuera` dejan de frenar al **owner** cuando el conteo salió de su
  sesión o con su nombre. En «🗂 Ver conteos», «Aprobar» y «Confirmar» le quedan prendidos.
- **No cambia:** el manager no aprueba lo que contó (I16); un parcial, un reemplazado, uno con reconteo pedido o con números «a
  confirmar» no se aprueba; contador y demás roles, 42501. Queda quién contó y quién aprobó.
- Sin tablas, datos, Edge, caja (I5) ni sagrados.

## Orden

Después de la 294. El Recetario PR 6 tenía dada la 293: si entra después, se renumera (R16).

## Huellas (md5 de prosrc sin espacios)

| Función | antes (prod = staging) | después |
|---|---|---|
| `inv_conteo_aprobar` | `48e06d55ec747def38341fa4f90e3ecf` | `d0869db8072ee7379ee70ef44583074c` |
| `inv_conteo_confirmar_fuera` | `bc3283703d03e255ca6f2bceef1c20b4` | `59d83dfff9dde36a76c5649d0fcf30d2` |

La migración trae guarda: si las de «antes» no coinciden, se para sin tocar nada.

## Prueba en staging (21-dic, transacción descartada, usuarios ficticios con su JWT)

**«295-OK · pasaron 19 de 19»** (la batería del repo más un control de huellas). Antes de la 295 el owner recibe I16; después
aprueba y confirma lo suyo; el manager sigue frenado con su sesión y con su nombre; rollback exacto. En el conector se aplicó con
reemplazo de texto sobre la función vigente y se comprobó que la huella es la del archivo.
P2: no aplica (misma consulta por clave primaria; no recorre historial).

## Humo de después (solo lectura)

Ledger 295 con una sola fila, las dos huellas de «después», «Supabase Preview» en success. Validación física: el dueño aprueba
un lugar del 14-dic que salió de su sesión.

## Vuelta atrás

`scripts/sql/295_rollback.sql` como migración nueva (regla 10). Lo ya aprobado queda aprobado.

## Firma y bitácora

**Aplicada en prod el 21-dic-2026** por merge → Branching: #604, merge `660c108` (07:30 CR, hora del merge en git). Firma del dueño por pop-up: «Firmo #604» (07:18 CR), válida para el SHA que resultara de traer `main`; árbol idéntico al firmado (`0f850865`). Verificador independiente: listo. Gate verde (según el mensaje del merge).

Ledger de prod en 301 el 21-dic (leído por la sesión coordinadora). Hora en que se aplicó, lecturas previas y humo de después: no consta.
