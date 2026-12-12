# Pase a PROD de la mig 262 (Compras: regla por proveedor para las líneas de foto) — CON FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (tabla nueva, columna y check nuevos en `inv_foto_lineas`, trigger en `suppliers`), tres
cuentas nuevas en `pl_cuentas` y `inv_cola` reemplazada. No se mergea ni se aplica sin su firma por chat sobre el SHA de
cabeza del PR.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron). Rama
`claude/inv-regla-por-proveedor` sobre `main` `35f68bf` (traído con merge). Responsables: ejecución = sesión coordinadora del día · control =
el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente recomendado: esquema). **Validación física: sí**
(el owner, el contador y el manager ven la pantalla nueva; ver §1). Orden: la 260 (#537, `fe_conciliacion`) ya está en `main` y la
rama la trajo; la 261 es de otro agente (`claude/mi-rendimiento-sin-total`) y es independiente. Número 262 por R16 (la 259
quedaba ≤ ledger 260).

## 1. Qué pasa y qué no

**Pasa (base):**
- `pl_cuentas` + `entretenimiento` («Entretenimiento», gasto operativo, cuenta de finanzas de música y entretenimiento si
  existe), `delivery` («Delivery») y `envios` («Envíos»), sin cuenta de finanzas (como las del 10-dic). Si ya existen, no se tocan.
- Tabla nueva `inv_foto_regla_proveedor`: UNA regla vigente por local y proveedor del pago (`documents.linked_movement_id →
  cash_movements.supplier_id`), destino cuenta de gasto o `no_compra`; rastro (quién, rol, cuándo, nota, baja, origen).
  **Solo toca líneas «recibo sin FE»** (verificador, ronda 2; regla de la 209): lo que espera una FE («falta FE», vencida o
  no) nunca se resuelve por foto y sigue en la cola avisando que espera su factura.
- `inv_foto_lineas` + `regla_id` y destino `no_compra` (solo con regla). Una línea resuelta por regla es una decisión más
  (por = quien creó la regla, en = cuándo se aplicó).
- RPC `inv_foto_regla_crear` (resuelve YA las pendientes de ese proveedor en ese local), `inv_foto_regla_quitar` (vuelven a la
  cola) e `inv_foto_reglas_aplicar` (fotos nuevas; la pantalla la llama al abrir y con «Actualizar»). Permisos = los de
  `inv_foto_confirmar`: owner, contador y el manager de su local.
- Trigger `trg_inv_foto_regla_union` en `suppliers` (al poner `fusionado_en`): la regla del absorbido pasa al que queda; si
  el que queda tiene la misma, se juntan; si tiene otra, manda la del que queda, las líneas del absorbido se re-resuelven con
  ella y queda un aviso 30 días. La búsqueda de la regla sigue `fusionado_en` hasta el que queda.
  **Límite (decidido, ronda 2):** el trigger actúa solo en la PRIMERA unión (`fusionado_en` de null a algo). Una cadena
  (A→B y después B→C) sí está cubierta: la regla de B pasa a C en la segunda unión. **Cambiar el destino** de una unión
  (B→D) no mueve nada porque la regla de A ya se pasó a B en la primera; **deshacer la unión** (`fusionado_en` → null) no
  devuelve la regla a A: las fotos de A quedan en la cola (A sin regla) hasta que alguien le cree la suya, y lo ya resuelto
  sigue con la regla de B (su «Deshacer» lo devuelve). No hay herramienta que cambie o deshaga uniones (la 231 solo lista
  candidatos; el «PR 7» las va a escribir): cuando exista, ese PR decide si hace falta más.
- `inv_cola` (242, guarda md5): las fotos de un proveedor con regla no salen; cada foto trae `supplier_id` y
  `proveedor_ficha`; listas nuevas `reglas_foto` y `reglas_foto_avisos`. Sin reglas, la cola es idéntica (caso A2).

**Las cuentas nuevas todavía no aparecen en ningún P&L:** hoy ninguna función lee `inv_foto_lineas.cuenta_pl` para plata
(el gasto de esos pagos sigue saliendo de la Caja como siempre). La regla **ordena la cola**; no cambia ningún número del
P&L ni de costos hasta que un PR aparte lea estas decisiones.

**No pasa:** I5 (no escribe `cash_movements`: solo lee `supplier_id`), `documents`, `inv_movimientos`, pagos, Bandeja, `fe_*`,
`inv_foto_confirmar`, `inv_compras_sincronizar`, sagrados, montos. Ninguna función lee hoy `inv_foto_lineas.cuenta_pl` para
plata: la regla solo decide a qué cuenta va el COSTO de la línea de foto. Al aplicar la migración **no se crea ninguna
regla** (se crean desde la pantalla). La unificación de los 3 proveedores de delivery NO va acá (carga aparte con firma).

**Qué ve el personal (owner, contador, manager en Inventario → «🧮 Líneas y costos»):** las fotos agrupadas por proveedor,
con «Todo lo de este proveedor va a…» + «Aplicar a todo» (confirmación con el número de líneas) y la lista «Proveedores que
no son inventario» con «Deshacer». Guía: `docs/sop-app/INVENTARIO.md` (fila de Inventario).

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/262_inv_foto_regla_proveedor.sql`: anotar al firmar.
- Guarda (leída en PROD y staging en solo lectura el 12-dic, ledger 257 en los dos): `inv_cola` md5(prosrc sin espacios)
  `90ba31dc3927a61cc853629a96cc6eae` (= la de la 242 en el repo); checks de destino de `inv_foto_lineas` = los de la 208.
- `inv_cola` nueva: `7368e562fa9dc5ec260ddf68a739c021`.

## 3. Lecturas previas en prod (solo lectura, 12-dic, ledger 257; solo conteos)

`inv_cola('santa-teresa')` como owner, **después de la 260** (dato del verificador): **166 líneas de foto** = 121 «falta FE»
(la pantalla no las ofrece: esperan su FE; la regla no las toca) + **45 «recibo sin FE»** (las que se confirman una por una).
(Antes de la 260, el 12-dic temprano: 195 = 150 + 45.)

| Regla pedida por el dueño | Proveedores (tipo) | Líneas que resuelve hoy |
|---|---|---|
| → Entretenimiento | 1 (músicos) | 17 |
| → Envíos | 1 (encomiendas) | 13 |
| → Delivery | 3 (repartidor, tres fichas; se unifican aparte) | 8 (5 + 2 + 1) |
| → No es compra | 1 (pago a empleados) | 6 |
| **Total** | 6 | **44 de 45** (queda 1, de mantenimiento) |

Ninguno de esos 6 proveedores tenía líneas «falta FE» (y aunque las tuviera, la regla no las toca). Las 3 cuentas nuevas no existen en prod; la cuenta de finanzas de
música y entretenimiento sí.

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, una transacción que aborta siempre, datos ficticios «Zzp262»/«prueba-262»): batería
  `scripts/sql/262_pruebas.sql` armada con `262_pruebas.py --armar --conector --compacto` (la `inv_cola` de la 262 se arma en
  la base desde la viva de la 242 y se exige md5 = el del archivo; cada función nueva se compara por md5 con el archivo).
  **Ronda 2 (verificador, 12-dic): la regla solo toca «recibo sin FE».** Caso nuevo **B5**: proveedor ficticio que emite FE
  (ventana 2 días) con una foto de hace 5 días («falta FE vencida», 2 líneas) y otra de ayer: crear la regla y «aplicar»
  resuelven 0 líneas y la cola sigue mostrando las 2 vencidas. Mutaciones nuevas: **M7** (aplicar también toma las vencidas)
  y **M8** (la cola saca también lo que espera FE) → muerden. Corrida enfocada de la ronda 2 con los cuerpos del archivo
  (md5 por función = el archivo): A2, B1–B5, C1–C4 y M1–M8 en verde (18/18). A1, A3, A4, P2 y R1 vienen de la corrida
  anterior (lo que miden no cambió). **Staging está en ledger 257 (sin la 260)**: las corridas son sin la 260; la 260 solo
  cambia la cédula del cruce, no `supplier_id` ni el estado «recibo sin FE» que usa la regla.
  Corrida anterior (ronda 1, número 262, 12-dic): **20/20** (A1–A4, B1–B4, C1–C4, P2, M1–M6 muerden, R1).
  Una corrida anterior (número 259) probó «crear sin mirar el local» como M1 y **no mordió**: `fe_conciliacion` también frena
  al manager de otro local (doble llave); se cambió por «deshacer sin mirar el local», que sí muerde.
- **P2** (staging, 216 líneas de foto, 200 de un mismo proveedor): `inv_cola` 71 ms antes → 66 ms después; crear la regla de
  200 líneas: 27 ms. Prod tiene 195.
- **Contrato estático** `src/shared/api/invCompras.contrato262.test.ts` (Gate): md5 de la guarda, `inv_cola` nueva = la de la
  242 + lo marcado, rollback letra por letra, nada de Caja ni red, permisos, contrato con la app. Render:
  `InvLineasCostos.render.test.tsx` (grupos, confirmación, solo cuentas de gasto, «no es compra», «Deshacer», aviso).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select count(*) from supabase_migrations.schema_migrations where version = '262') as fila_262,             -- 0 → 1
       (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_cola(text)'::regprocedure) as cola, -- 90ba31dc… → 7368e562…
       (select count(*) from public.pl_cuentas where id in ('entretenimiento', 'delivery', 'envios')) as cuentas,       -- 0 → 3
       to_regclass('public.inv_foto_regla_proveedor') is not null as tabla,                                           -- false → true
       (select count(*) from public.inv_foto_lineas) as lineas,                                                        -- igual
       (select count(*) from public.cash_movements) as caja,                                                           -- igual (salvo uso normal)
       (select count(*) from public.inv_movimientos) as movs;                                                          -- igual (salvo uso normal)
rollback;
```
Después, como owner: `jsonb_array_length(inv_cola('santa-teresa') -> 'fotos')` = lo de antes (sin reglas, la cola no cambia).

## 6. Criterios de parada

- La guarda frena (md5 de `inv_cola` o checks distintos): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 262 con su `name`.
- La cola de fotos cambia sin reglas, o `inv_foto_lineas` cambia al aplicar.

## 7. Vuelta atrás

`scripts/sql/262_rollback.sql` (una transacción): saca trigger y funciones, borra las filas de `inv_foto_lineas` que puso una
regla (vuelven a la cola; no tienen movimiento), deja `regla_id` fuera y los checks de la 208, y `inv_cola` letra por letra
como la 242 (lo comprueba por md5). **Conserva** la tabla de reglas (las vigentes quedan en baja «vuelta_atras») y las 3
cuentas (otras tablas pueden citarlas). Regla 10: con la 262 en el ledger, su `.sql` se queda en `main` y la vuelta atrás
va como migración nueva con este cuerpo. Probada en staging dentro de la batería (R1).

## 8. Después del merge (con el dueño)

Crear las reglas desde la pantalla (o con su firma, por SQL con su usuario): músicos → Entretenimiento, encomiendas → Envíos,
los 3 de delivery → Delivery (o uno solo, si la unificación entra antes), pago a empleados → No es compra. Esperado: 44 líneas.

## 9. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | Firma sobre el SHA | dueño | |
| | Merge → Branching | coordinador | |
| | Humo después | coordinador | |
