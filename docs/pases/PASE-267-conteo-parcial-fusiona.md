# Pase a PROD de la mig 267 (conteo: un parcial nuevo no borra lo ya contado) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA).
Reemplaza dos funciones (`_inv_conteo_guardar` de la 256 y `_inv_conteo_catalogo` de la 254) con guarda md5. No toca
esquema, datos existentes, plata ni `cash_movements` (I5). Sin Edge, secretos, cron ni pg_net.

Vía: **merge → Branching** (regla 1). Ejecución = sesión coordinadora del día · control = el dueño (firma + validación
física corta, §6). El dato del incidente ya se arregló a mano el 14-dic (§7): este pase no toca datos.

## 1. Qué pasa y qué no

**Pasa:**
- `_inv_conteo_guardar`: un parcial (o un «completo» al que le faltan productos) que reemplaza al vigente del mismo
  lugar y día **fusiona**: lo que viene pisa solo esos productos; los demás se copian del vigente (si siguen activos
  en el lugar), con su banda y confirmación. Si con eso no falta ninguno y se pidió «Enviar» o el vigente ya era
  completo, queda completo. Devuelve `fusionadas`. El vigente sigue quedando «reemplazado» con sus líneas intactas.
- Lo de la 254/256 no cambia y va ANTES de la fusión: lo aprobado no se pisa sin «Pedir reconteo»; el reconteo de un
  aprobado entra solo completo. Nunca se fusiona sobre un aprobado.
- `_inv_conteo_catalogo`: el envío vigente **sin aprobar** de cada lugar trae `lineas` (producto, cantidad, cerradas,
  fracción, confirmaciones). Aprobado: `lineas: []`. Nada de stock, costo, proveedor ni «la vez pasada».
- Pantalla (app «Satori Conteo» y `/conteo/`): al reabrir un lugar se ve lo ya enviado hoy + el borrador del aparato
  (gana el borrador). «+» (Sumar) al lado de lo ya contado (12 + 3 = 15); no aparece en un lugar aprobado.

**No pasa:** esquema, `inv_conteo_envios`/`inv_conteo_lineas` existentes, aprobaciones, stock, `inv_productos`,
`inv_movimientos`, permisos de ejecución (misma firma), `cash_movements` (I5), sagrados.

## 2. Huellas

- Guarda (md5 del cuerpo sin espacios), **leída en PROD en solo lectura el 14-dic con ledger 266, igual a staging**:
  `_inv_conteo_guardar` `3b059344dc6e9f7627d51000dabcb64c` · `_inv_conteo_catalogo` `80c0e4ce152aa020e72f036498df91ee`.
  Si algo no calza, para sin tocar nada. Re-leerlas el día del pase.
- Con la 267: `_inv_conteo_guardar` `b97ed8401630ee689a5cca36c883a9f1` · `_inv_conteo_catalogo`
  `417866196c2e0d91741f0a1e8bac9b97` (las pide la guarda del rollback; lo prueba `supabase/migraciones267.test.ts`).

## 3. P2 (medición)

| Dato | Valor |
|---|---|
| Batería en staging (14-dic, ROLLBACK, `scripts/sql/267_pruebas.sql`) | 13 casos verdes; mutaciones M1–M5 muerden (6 · 1 · 7 · 1 · 1 casos caen; M5 re-corrida con el caso 12a final); vuelta atrás ok (md5 vuelve a 3b05… / 80c0…) |
| Caso EXACTO del 14-dic en staging: 53 líneas → parcial de 1 → vigente con 53 y el corregido | `_inv_conteo_guardar` 10,3 ms |
| Staging, 400 productos en un lugar → parcial de 1 | guardar 21,6 ms (399 fusionadas) · catálogo 12,0 ms |
| **Prod** (solo lectura): subconsulta de líneas del catálogo, Barra (4 lugares, el de 53 líneas incluido) | ~8 ms |

## 4. Humo

**Antes** (prod, `begin read only … rollback`): ledger = 266 (o la última); huellas del §2;
`select count(*) from inv_conteo_envios` → N; `select count(*) from inv_conteo_lineas` → M.

**Después** (prod, solo lectura):
1. Ledger = 267; huellas nuevas del §2.
2. `_inv_conteo_catalogo('santa-teresa', 'barra')`: cada lugar con envío vigente sin aprobar trae `envio.lineas` con
   el mismo número de líneas que su envío; los aprobados, `[]`.
3. N y M iguales; `cash_movements` sin cambios.

## 5. Vuelta atrás

`scripts/sql/267_rollback.sql` como migración NUEVA (regla 10): vuelve las dos funciones al texto EXACTO de la 256 / 254
(guarda md5 de la 267). No toca datos: los envíos ya fusionados quedan como están (sus líneas son reales). La pantalla
sin la 267 sigue andando: sin `lineas` en el catálogo, vuelve a leer solo el borrador (y vuelve el riesgo del 14-dic).

## 6. Validación física (corta)

En la tablet (Satori Conteo), un lugar de prueba: contar 3 productos → «Seguir después» → salir →
entrar desde otro aparato o con sesión → los 3 números aparecen → corregir uno → «Seguir después» →
en «Ver conteos» el lugar tiene los 3 (uno corregido). Probar «+» en uno (12 + 3 = 15).

## 7. Dato del incidente — YA HECHO A MANO EL 14-DIC, NO APLICAR

El coordinador lo recuperó en prod con firma del dueño el 14-dic (13:4x CR): el envío de 53 líneas de Barra · Heladera
volvió a vigente con la corrección y un producto sumado (54 líneas); el de 1 línea quedó «reemplazado». Verificado en
prod en solo lectura el 14-dic: vigente `246d59f8…` parcial, sin aprobar, 54 líneas · `8b5cabcb…` reemplazado por él,
1 línea. Este pase no toca datos.

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| | | |
