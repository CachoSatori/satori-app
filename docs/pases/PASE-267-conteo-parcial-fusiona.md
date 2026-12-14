# Pase a PROD de la mig 267 (conteo: un parcial nuevo no borra lo ya contado) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR (Gate verde de ESE SHA).
Reemplaza dos funciones (`_inv_conteo_guardar` de la 256 y `_inv_conteo_catalogo` de la 254) con guarda md5. No toca
esquema, datos existentes, plata ni `cash_movements` (I5). Sin Edge, secretos, cron ni pg_net.

Vía: **merge → Branching** (regla 1). Ejecución = sesión coordinadora del día · control = el dueño (firma + validación
física corta, §6). El arreglo del dato del incidente (§7) es un paso APARTE, con su propia firma.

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
| Batería en staging (14-dic, ROLLBACK, `scripts/sql/267_pruebas.sql`) | 13 casos verdes; M1–M4 muerden; vuelta atrás ok (md5 vuelve a 3b05… / 80c0…). M5 vivía (otra P0001 tapaba la de la 256): caso 12a ajustado a ese rechazo, **sin re-correr** (ver PR) |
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

## 7. Dato del incidente (paso aparte, con firma propia)

Barra · Heladera, 14-dic: vigente `8b5cabcb-fd14-42f6-b2c3-53406ca2efdd` (13:42, 1 línea) reemplazó a
`246d59f8-c125-4c2b-a586-34ad9b0626f8` (13:38, 53 líneas). Con la 267 aplicada, lo más simple es que el encargado
reabra el lugar… pero el catálogo mostraría solo la línea vigente. Arreglo propuesto (prod, una transacción, después
de la 267 y con firma): copiar al vigente las líneas del reemplazado que no tiene (misma regla que la fusión).

```sql
begin;
insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado, fuera_banda, fuera_confirmado)
select '8b5cabcb-fd14-42f6-b2c3-53406ca2efdd', l.producto_id, l.cantidad, l.cerradas, l.fraccion, l.gramos_confirmado, l.fuera_banda, l.fuera_confirmado
  from public.inv_conteo_lineas l
 where l.envio_id = '246d59f8-c125-4c2b-a586-34ad9b0626f8'
   and not exists (select 1 from public.inv_conteo_lineas n where n.envio_id = '8b5cabcb-fd14-42f6-b2c3-53406ca2efdd' and n.producto_id = l.producto_id);
-- esperado: 52 filas (53 − el corregido). Si no da 52, o el vigente ya no es 8b5cabcb…, o está aprobado: ROLLBACK.
select count(*) from public.inv_conteo_lineas where envio_id = '8b5cabcb-fd14-42f6-b2c3-53406ca2efdd';   -- 53
commit;
```
Antes, en solo lectura: el vigente sigue siendo `8b5cabcb…`, `aprobado_en` nulo, 1 línea; el reemplazado tiene 53.
Si mientras tanto se volvió a contar el lugar, este paso NO va (lo nuevo ya fusionó con lo vigente).

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| | | |
