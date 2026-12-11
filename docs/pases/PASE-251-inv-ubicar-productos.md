# Pase a PROD de la mig 251 (Inventario: ubicar productos) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (dos tablas nuevas y seis funciones). No se mergea ni se aplica sin su firma por
chat sobre el SHA de cabeza del PR. **La carga de sugerencias es un paso aparte, con su propia firma:** este pase NO
carga nada en prod.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: **después de la 247 y la 249** (la guarda
las exige; si faltan, para sin tocar nada). Responsables: ejecución = sesión coordinadora del día · control = el dueño
(firma sobre el SHA, Gate verde; verificador independiente de esquema y permisos). Validación física: sí (el jefe de
barra recorre «Ubicar productos» en su celular).

## 1. Qué pasa y qué no

**Pasa:** `inv_ubicar_propuestas` (qué se propuso y qué decidió el jefe: planilla · sugerencia · «no se guarda en esta
área») e `inv_ubicar_acciones` (cada toque con lo que cambió, para «Deshacer»), las dos con RLS y SIN grants (se usan
solo por funciones). `inv_ubicar_pendientes`, `inv_ubicar_buscar`, `inv_ubicar` e `inv_ubicar_deshacer` para `authenticated` (tocan quienes
pasan `_inv_puede_configurar`: owner, manager del local, jefe de ESA área; leen además los de `_inv_conteo_gerencia`,
contador incluido, con «puede» = false). «Deshacer» reactiva la misma fila de `inv_producto_lugar` (conserva `origen_id`); `inv_ubicar_propuestas_cargar` sin EXECUTE para
la API; tres ayudantes internos sin EXECUTE.

**No pasa:** ningún dato cambia al aplicar (tablas nuevas vacías). No reemplaza ninguna función de la 244/247/249. Ningún
pago, cierre, propina ni sagrado; I5: no escribe `cash_movements`; no toca `inv_productos` ni `inv_movimientos`.
`anon`: nada. Sin `pg_net`.

## 2. Lecturas previas en prod (solo lectura)

- `select max(version) from supabase_migrations.schema_migrations` ≥ 249 (247 y 249 aplicadas).
- `select count(*) from inv_producto_lugar where activo` (para el humo: no cambia al aplicar).

## 3. Prueba en staging (11-dic)

- `scripts/sql/251_pruebas.sql` (armado con `251_pruebas.py`) en UNA transacción con ROLLBACK sobre staging (244, 247,
  248, 249 aplicadas): **17/17 casos, 13/13 mutaciones muerden**, rollback probado (objetos fuera, la 247 intacta).
- P2 con el dato real de la planilla en staging: Barra 4 lugares · 87 por confirmar · 51 ms; Cocina 8 · 43 · 5 ms. Con el
  volumen real de sugerencias (47 y 87, productos ficticios en los lugares reales): Barra 134 · 13 ms; Cocina 130 · 7 ms.
- La 251 NO quedó aplicada en staging (sin firma).

**Ronda 2 (11-dic, base del PR = `claude/inventario-c4-arranque`):** batería ampliada a **19 casos y 19 mutaciones**
(deshacer con la misma fila, contador en solo lectura, «también está en», buscar). **NO PROBADA en staging en esta
ronda:** el permiso automático canceló el rollback de la 251 vieja en staging; la 251 nueva solo se aplicó en un
Postgres local con tablas mínimas (sintaxis y un humo de deshacer, contador y ya_en). Pendiente: rollback de la vieja,
aplicar la nueva y correr `251_pruebas.sql` en staging.

## 4. Humo después

- `to_regclass('public.inv_ubicar_propuestas')` y `('public.inv_ubicar_acciones')` existen; las cinco funciones existen.
- `has_function_privilege('authenticated', 'public.inv_ubicar_propuestas_cargar(text,text,uuid,jsonb)', 'execute')` = false.
- `count(*)` de `inv_producto_lugar where activo` = el de antes.

## 5. Carga de sugerencias (paso aparte, con firma)

`scripts/inventario-c4/correr.test.ts` deja `propuestas-barra.json` y `propuestas-cocina.json` fuera del repo (11-dic:
47 y 87, todas con lugar y producto válidos según la simulación local). Se cargan con
`select public.inv_ubicar_propuestas_cargar('<local>', '<área>', '<owner>', '<plan>'::jsonb)` como dueño de la base,
después de la carga de la 249 en ese local. Repetible: una segunda corrida no agrega nada.

## 6. Criterios de parada

La guarda falla (falta 247 o 249) · el humo no da · cualquier error de Branching. Se para y se avisa.

## 7. Vuelta atrás

`scripts/sql/251_rollback.sql` (saca funciones y tablas; lo ubicado queda en `inv_producto_lugar`). Con la fila 251 en
el ledger de prod, la vuelta atrás va como migración nueva (regla 10).

## 8. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| | | |
