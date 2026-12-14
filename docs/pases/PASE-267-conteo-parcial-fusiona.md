# Pase a PROD de la mig 267 (conteo: un parcial nuevo no borra lo ya contado) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA).
Reemplaza dos funciones (`_inv_conteo_guardar` de la 256 y `_inv_conteo_catalogo` de la 254) con guarda md5 y agrega
UNA columna nullable (`inv_conteo_lineas.contado_en timestamptz`, sin default ni backfill). No toca datos existentes,
plata ni `cash_movements` (I5). Sin Edge, secretos, cron ni pg_net.

Vía: **merge → Branching** (regla 1). Ejecución = sesión coordinadora del día · control = el dueño (firma + validación
física corta, §6). El dato del incidente ya se arregló a mano el 14-dic (§7): este pase no toca datos.

## 1. Qué pasa y qué no

**Pasa:**
- `_inv_conteo_guardar`: un parcial (o un «completo» al que le faltan productos) que reemplaza al vigente del mismo
  lugar y día **fusiona**: lo que viene pisa solo esos productos; los demás se copian del vigente (si siguen activos
  en el lugar), con su banda y confirmación. Si con eso no falta ninguno y se pidió «Enviar» o el vigente ya era
  completo, queda completo. Devuelve `fusionadas`. El vigente sigue quedando «reemplazado» con sus líneas intactas.
- Ronda 2 (A3): cada línea guarda `contado_en` (la hora del envío que la tecleó; las copiadas conservan la suya). Por
  producto, si la línea vigente es más nueva que el `enviado_en` del envío que llega, **no se pisa** (se copia la
  vigente). Devuelve `viejas`. Un envío con el mismo id sigue siendo «repetido» (no duplica).
- Ronda 3 (reloj): la hora de cada línea **no** es la del reloj del aparato: es la del servidor al recibir menos lo que el
  dato esperó en el aparato (`reloj_aparato` − `enviado_en`, los dos del mismo reloj; la cola pone `reloj_aparato` en
  cada intento). Sin `reloj_aparato` (pantalla vieja en caché): `enviado_en`, nunca más adelante que el servidor. Null en
  líneas de antes de la 267 = `recibido_en` de su envío. La fecha del conteo sale de esa misma hora. Lo que no pisa
  vuelve en `descartadas` ([{producto_id, nombre}]) y la pantalla lo avisa («había un dato más nuevo») hasta «Entendido».
- Lo de la 254/256 no cambia y va ANTES de la fusión: lo aprobado no se pisa sin «Pedir reconteo»; el reconteo de un
  aprobado entra solo completo. Nunca se fusiona sobre un aprobado.
- `_inv_conteo_catalogo`: el envío vigente **sin aprobar** de cada lugar trae `lineas` (producto, cantidad, cerradas,
  fracción, confirmaciones). Aprobado: `lineas: []`. Nada de stock, costo, proveedor ni «la vez pasada».
- Pantalla (app «Satori Conteo» y `/conteo/`), ronda 2: al reabrir un lugar se ve lo guardado hoy (base + cola del
  aparato) + lo tecleado acá sin guardar; el borrador guarda SOLO lo tocado en el aparato y se vacía al guardar (A1/A3).
  Dentro del lugar un solo botón «Guardar y seguir → <siguiente>» (parcial que la base fusiona); «Terminar conteo de
  <área>» en Lugares, con confirmación, manda cada lugar como completo y deja el área terminada en el aparato; estados
  «Sin contar / Guardado (N de M) / Terminado». «+» (Sumar) sin «No hay (0)».

**No pasa:** otro esquema que la columna, filas existentes de `inv_conteo_envios`/`inv_conteo_lineas`, aprobaciones, stock, `inv_productos`,
`inv_movimientos`, permisos de ejecución (misma firma), `cash_movements` (I5), sagrados.

## 2. Huellas

- Guarda (md5 del cuerpo sin espacios), **leída en PROD en solo lectura el 14-dic con ledger 266, igual a staging**:
  `_inv_conteo_guardar` `3b059344dc6e9f7627d51000dabcb64c` · `_inv_conteo_catalogo` `80c0e4ce152aa020e72f036498df91ee`.
  Si algo no calza, para sin tocar nada. Re-leerlas el día del pase.
- Con la 267: `_inv_conteo_guardar` `5b48d4aa19c46c76ed1151eac051c09c` · `_inv_conteo_catalogo`
  `417866196c2e0d91741f0a1e8bac9b97` (las pide la guarda del rollback; lo prueba `supabase/migraciones267.test.ts`).
  La columna `inv_conteo_lineas.contado_en` existe (timestamptz, nullable).

## 3. P2 (medición)

| Dato | Valor |
|---|---|
| Batería en staging (14-dic 15:3x, ronda 3, ROLLBACK, `scripts/sql/267_pruebas.sql`) | `267-OK · 23 casos` (16 de antes + 16–20b de reloj ±5 min y «descartadas»); M1–M9 muerden (12 · 1 · 10 · 1 · 1 · 4 · 3 · 7 · 2); vuelta atrás ok; 53 líneas 12,4 ms · 400 líneas guardar 29,0 ms (399 fusionadas) · catálogo 11,6 ms |
| Batería en staging (14-dic 14:5x, ronda 2, ROLLBACK, `scripts/sql/267_pruebas.sql`) | 16 casos verdes (con 14 «reenvío viejo de las 13:50 no pisa la corrección de las 14:21», 14b hora por línea, 15 «53 → 1 → 53»); mutaciones M1–M7 muerden (8 · 1 · 7 · 1 · 1 · 2 · 2 casos caen); vuelta atrás ok (md5 vuelve a 3b05… / 80c0… y la columna sale) |
| Caso EXACTO del 14-dic en staging: 53 líneas → parcial de 1 → vigente con 53 y el corregido | `_inv_conteo_guardar` 10,2 ms |
| Staging, 400 productos en un lugar → parcial de 1 | guardar 27,7 ms (399 fusionadas) · catálogo 15,3 ms |
| **Prod** (solo lectura): subconsulta de líneas del catálogo, Barra (4 lugares, el de 53 líneas incluido) | ~8 ms |

## 4. Humo

**Antes** (prod, `begin read only … rollback`): ledger = 266 (o la última); huellas del §2;
`select count(*) from inv_conteo_envios` → N; `select count(*) from inv_conteo_lineas` → M.

**Después** (prod, solo lectura):
1. Ledger = 267; huellas nuevas del §2; `contado_en` en `information_schema.columns` de `inv_conteo_lineas`.
2. `_inv_conteo_catalogo('santa-teresa', 'barra')`: cada lugar con envío vigente sin aprobar trae `envio.lineas` con
   el mismo número de líneas que su envío; los aprobados, `[]`.
3. N y M iguales; `cash_movements` sin cambios.

## 5. Vuelta atrás

`scripts/sql/267_rollback.sql` como migración NUEVA (regla 10): vuelve las dos funciones al texto EXACTO de la 256 / 254
(guarda md5 de la 267) y saca la columna `contado_en` (solo la usa la 267). No toca otras filas: los envíos ya fusionados quedan como están (sus líneas son reales). La pantalla
sin la 267 sigue andando: sin `lineas` en el catálogo, vuelve a leer solo el borrador (y vuelve el riesgo del 14-dic).

## 6. Validación física (corta)

En la tablet (Satori Conteo), un área de prueba: contar 3 productos de un lugar → «Guardar y seguir → <siguiente>» →
volver a Lugares: «Guardado (3 de M)» → cerrar y abrir la app → entrar al lugar: los 3 números aparecen → desde otro
aparato o con sesión, corregir uno → en la tablet se ve la corrección → «+» en otro (12 + 3 = 15; sin «No hay (0)») →
«Terminar conteo de <área>» → confirmación con «sin contar» y «sin dato» → «Sí, terminé» → «terminado hoy en este
aparato» y en «Ver conteos» el lugar con todo (uno corregido).

## 7. Dato del incidente — recuperado a mano dos veces el 14-dic (13:4x y 14:4x); NO APLICAR

Recuperado a mano dos veces el 14-dic (13:4x y 14:4x CR), por el coordinador con firma del dueño. La primera (13:4x): el envío de 53 líneas de Barra · Heladera
volvió a vigente con la corrección y un producto sumado (54 líneas); el de 1 línea quedó «reemplazado». Verificado en
prod en solo lectura el 14-dic: vigente `246d59f8…` parcial, sin aprobar, 54 líneas · `8b5cabcb…` reemplazado por él,
1 línea. La segunda (14:4x): a las 14:30 la tablet mandó otro parcial de 1 línea (`7edc46ff…`, enviado 14:30:42, id
nuevo, la misma línea que el de las 13:42) que tapó el de 54; se volvió a dejar vigente el de 54. Leído en prod en solo
lectura: no fue la cola (un reintento lleva el mismo id y la base lo da por «repetido»), fue el **borrador** de la
tablet, que tras un parcial seguía con la línea de las 13:42 y la pantalla de prod solo leía el borrador. Lo arreglan
el borrador nuevo (solo lo tocado, se vacía al guardar) y la hora por línea de la base (A3). Este pase no toca datos.

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| | | |
