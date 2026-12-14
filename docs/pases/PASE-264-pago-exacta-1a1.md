# Pase a PROD de la mig 264 (pago ↔ FE exacta 1 a 1) — CON FIRMA

⛔ No se mergea ni se aplica sin la firma del dueño por chat sobre el SHA de cabeza del PR #542 (Gate verde de ESE SHA).
Toca esquema (check de `fe_pago_grupos.origen`) y crea tres funciones; no toca plata ni `cash_movements`.

Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron, sin pg_net; nada bajo
`supabase/functions/`). Rama `claude/fe-pago-exacta-1a1` sobre `main` `e44ec33`. Ejecución = sesión coordinadora del día ·
control = el dueño (firma + validación física corta, §6). Verificador independiente: pasó una ronda (CAMBIOS: PASE, P2,
empates, fecha CR), arreglado en esta cabeza.

## 1. Qué pasa y qué no

**Pasa:**
- `fe_pago_grupos_origen_chk` admite `exacta_264` (además de `candidato_211`).
- `_fe_pago_exactas(local, cruce)` (interna, solo lectura): pareja exacta pago ↔ FE (mismo proveedor vinculado al emisor,
  local y moneda; total ±₡1 / ±0,01; ≤ 7 días; pagos no rechazados de los últimos 130 días **en fecha CR**, sin grupo y
  que no son el pago de una recepción). Asigna sin reutilizar pago ni FE: menor distancia en días, menor diferencia, pago
  más viejo, ids. **Empate:** si una FE tiene dos o más pagos libres a la MISMA distancia, no se ofrece pareja
  (`tipo = 'empate'`).
- `fe_pago_exactas(local, con_cruce)`: owner, contador, manager de su local. Con `con_cruce` devuelve también el cruce
  (`fe_conciliacion(local, 120)`), así Pendientes lo lee **una sola vez**.
- `fe_pago_exacta_confirmar(movimiento)`: solo una pareja `exacta` (recalculada adentro, candado por pago y por FE): una
  fila de `fe_pago_grupos` con `origen = 'exacta_264'`.
- Pantalla (Caja → Pendientes, owner/manager/contador): «Calza con su factura electrónica (₡…, del d/m). [Confirmar]» o
  «Hay dos pagos iguales para esta factura: revisá si uno está repetido.»

**No pasa:** `fe_conciliacion`, `fe_pago_grupo_confirmar`, montos, estados de pago, `cash_movements` (I5), Bandeja,
Cruce de compras, sagrados. **Sin cruce automático** y **sin backfill** de los pagos aprobados (lo decide el dueño).

## 2. Huellas

- Guarda (md5 sin espacios de `prosrc`, prod = staging, ledger 263, 14-dic): `fe_conciliacion`
  `5f3756776e1fb7224cb1a120dc608e17` · `fe_pago_grupo_deshacer` `29cb4a739aff1bbb27e4a7da16591da8` ·
  `_fe_pago_grupo_candidato_guarda` `2ecf2d92654c1d007e39e5e9b8d516cb` · check de origen = el de la 211 · las tres
  funciones nuevas no existen · la 264 no está en el ledger. Si algo no calza, para sin tocar nada (probado en staging:
  G1–G3; rota a propósito, la prueba lo detecta: Gm1, Gm3).
- Blob de `supabase/migrations/264_fe_pago_exacta_1a1.sql`: anotar al firmar (`git rev-parse <sha>:supabase/migrations/264_fe_pago_exacta_1a1.sql`).

## 3. P2 (prod Santa Teresa, solo lectura)

| Dato | Valor |
|---|---|
| `fe_conciliacion(null, 120)` | ~305 ms (verificador) · 987 ms en una lectura en frío (14-dic, este agente) |
| Emparejamiento sobre el cruce ya leído | ~27 ms (verificador) |
| Pendientes antes del arreglo P2 | corría el cruce dos veces (~0,6 s) |
| Pendientes ahora | **una** lectura: `fe_pago_exactas(null, true)` trae cruce + parejas; si falla (antes de la 264), cae a `fe_conciliacion` como antes |
| Pagos con pareja exacta (130 días) | 76 (1 pendiente hoy); 1 FE con 2 pagos a la misma distancia → empate |
| Los 14 del síntoma | 12 con FE exacta (ya pagados el 14-dic); 2 del 13-dic sin FE todavía |

## 4. Humo

**Antes** (prod, `begin read only … rollback`, como owner por JWT):
1. `select max(version) from supabase_migrations.schema_migrations` = 263 (o la última que entró antes).
2. Las tres huellas del §2 iguales.
3. `select count(*) from fe_pago_grupos where vigente` → anotar N.

**Después** (prod, solo lectura):
1. Ledger = 264. `to_regprocedure('public.fe_pago_exactas(text,boolean)')`, `…_fe_pago_exactas(text,jsonb)` y
   `…fe_pago_exacta_confirmar(uuid)` no nulos; `anon` sin `execute`; la interna sin `execute` para `authenticated`.
2. `fe_pago_exactas(null, true)` como owner: `pares` con ~76 filas (±, cambia con el día), `cruce` = la salida de
   `fe_conciliacion(null, 120)`; tiempo ≈ el de `fe_conciliacion` + ~30 ms.
3. `fe_pago_grupos` vigentes = N (nadie confirmó nada todavía); `cash_movements` sin cambios.
4. `/api/salud` verde.

## 5. Vuelta atrás

- Una unión hecha por error: «deshacer» de la 207 (`fe_pago_grupo_deshacer(movimiento, nota)`) deshace también las de
  origen `exacta_264` (owner, contador o manager de su local).
- Toda la 264: `scripts/sql/264_rollback.sql` como migración NUEVA (regla 10: el `.sql` de la 264 se queda en main). Borra
  las tres funciones y devuelve el check de la 211; las uniones `exacta_264` quedan como unión común (origen null).
  Probada en staging (caso 91).
- La pantalla sin la 264 queda como hoy (si `fe_pago_exactas` no existe, lee el cruce como antes).

## 6. Validación física (corta) y primer día

- Owner en el celular, Caja → Pendientes: un pago con su FE exacta muestra «Calza con su factura electrónica (₡…, del
  d/m)»; «Confirmar» → la línea pasa a «✓ Cubre 1 factura electrónica (₡…)»; «✓ Pagado» sigue igual. El cajero no ve
  nada nuevo.
- Primer día: (1) cuántas `fe_pago_grupos` con `origen = 'exacta_264'` y cuántas deshechas (si se deshacen muchas, la
  regla calza mal); (2) que ningún pago muestre «Varias combinaciones…» teniendo su FE exacta; (3) cuántos «Hay dos pagos
  iguales…» aparecen (cada uno es un posible pago repetido: revisarlo con el encargado); (4) tiempo de carga de
  Pendientes (no debería subir: una lectura del cruce).
