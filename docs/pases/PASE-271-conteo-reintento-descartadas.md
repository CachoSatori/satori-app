# PASE-271 · Conteo: el reintento devuelve las «descartadas» y un reloj absurdo es «envío ilegible»

**Firma del dueño requerida** (esquema: una columna nueva, y una función que reemplaza otra). Rama `claude/menores-firma`.
Origen: menores del verificador de #552 (mig 267), 16-dic. **Firma: PENDIENTE** (SHA a fijar en el PR).

## Qué hace y qué no
- **Reintento:** si la respuesta de un envío se corta y el aparato reintenta con el mismo id, la base contestaba «repetido»
  sin `descartadas` y el aviso «había un dato más nuevo» se perdía. Ahora cada envío guarda sus descartadas (columna nueva
  `inv_conteo_envios.descartadas jsonb`, nullable, sin default ni backfill; solo se llena cuando hubo alguna) y las dos
  respuestas «repetido» las devuelven. El cliente ya las lee de toda respuesta «ok»: no cambia la app.
- **Reloj absurdo:** `reloj_aparato` o `enviado_en` en el año 290000, «infinity», o más de un año de espera daban
  «timestamp out of range» (22008). Ahora: «envío ilegible (id, empleado o fecha)» (22023), el error que la pantalla ya muestra.
- Reemplaza `_inv_conteo_guardar` (267) con guarda md5 `5b48d4aa…` (leída igual en prod y staging el 16-dic, ledger 270).
  Misma firma y permisos. Fuera de los tres bloques «271», el cuerpo es el de la 267 (lo prueba `supabase/migraciones271.test.ts`).
- **No** toca datos existentes, stock, catálogo ni `cash_movements` (I5). Sin `pg_net`. Sagrados intactos.

## Prerrequisitos
- Vía: **merge → Branching** (no a mano). Prod = staging = **270** (16-dic). La 271 es la siguiente.
- Gate verde sobre el SHA firmado; check «Supabase Preview» en success.

## Antes (solo lectura en PROD `yiczgdtirrkdvohdquzf`)
1. Ledger: `select max(version) from supabase_migrations.schema_migrations` → 270.
2. `md5(regexp_replace(prosrc, '\s', '', 'g'))` de `_inv_conteo_guardar` = `5b48d4aa19c46c76ed1151eac051c09c` (lo hace también
   el bloque `$guarda271$`, que se para si no coincide).
3. Humo: `select count(*) from public.inv_conteo_envios` y `select count(*) from public.inv_conteo_lineas` (16-dic: 47 y 1.241).
   Después del pase tienen que ser iguales: la 271 no cambia datos.

## P2 (medición)
- PROD (solo lectura, 16-dic): 47 envíos, 1.241 líneas, el envío más grande con 107 líneas. La 271 suma, por envío, un
  bloque con excepción (un savepoint) y, solo si hubo descartadas, un `update` de una fila por clave primaria. La batería
  de la 267 midió 400 líneas en milisegundos; el costo nuevo es constante por envío.

## Pruebas en staging
`python3 scripts/sql/271_pruebas.py` → correr con el conector de STAGING. Todo en una transacción descartada. Resultado del
16-dic: **271-OK · 11 casos · 4 mutaciones muerden** (M1 el reintento no devuelve las descartadas → caen 2; M2 el envío no
las guarda → caen 3; M3 sin atrapar el overflow → cae 1; M4 sin el tope de finitud y de un año → caen 3) · **vuelta atrás ok**
(vuelve al md5 de la 267 y sin la columna). Staging quedó en 270, sin la columna (verificado después).

## Después
1. Ledger: exactamente 1 fila `271` con su `name`.
2. La columna existe (`information_schema.columns`, `inv_conteo_envios.descartadas`, `jsonb`, nullable) y el md5 de
   `_inv_conteo_guardar` es `025964906884086ee0e3b2d8f27379b2`.
3. Humo de «Antes» 3: mismos números.

## Criterios de parada
- La guarda se para, el ledger no queda con 1 fila, o cambian los números de «Antes» 3 → parar y avisar; no improvisar.

## Vuelta atrás
`scripts/sql/271_rollback.sql`: devuelve `_inv_conteo_guardar` al texto exacto de la 267 y saca la columna. Con la 271 en
el ledger de prod, como migración nueva (regla 10), no borrando el `.sql`. La app sigue andando sin la 271 (el aviso tras
un reintento vuelve a perderse, como hoy).

## Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué | Resultado |
|---|---|---|---|
| | dueño | Firma sobre el SHA `________` | PENDIENTE |
