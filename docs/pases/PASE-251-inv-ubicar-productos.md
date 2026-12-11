# Pase a PROD de la mig 251 (Inventario: «Ubicar productos») — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (tres tablas nuevas y funciones nuevas). No se mergea ni se aplica sin su firma por
chat sobre el SHA de cabeza del PR. Va DESPUÉS de la 247 y la 249 (la guarda lo exige: sin ellas se para sin tocar nada).

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Responsables: ejecución = sesión coordinadora del
día · control = el dueño (firma sobre el SHA, Gate verde; verificador independiente de esquema y permisos). Validación
física: sí (el jefe de Barra y el de Cocina usan la pantalla en el celular).

## 1. Qué pasa y qué no

**Pasa:** `inv_ubicar_propuestas` (producto → lugar sugerido, con estado pendiente · confirmada · movida · descartada),
`inv_area_fuera` («no se guarda en esta área») e `inv_ubicar_acciones` (para Deshacer). Funciones para `authenticated`:
`inv_ubicar_estado`, `inv_ubicar_decidir`, `inv_ubicar_producto`, `inv_ubicar_deshacer` (los permisos los decide
`_inv_puede_configurar` de la 244: owner, manager del local, jefe vigente de esa área). `inv_ubicar_proponer`: sin
EXECUTE para la API (la corre el dueño de la base). Al aplicar, crea una propuesta «pendiente» por cada asignación
importada de la planilla (249) que siga activa: en prod hoy **ninguna** (la carga de la 249 todavía no se hizo).

**No pasa:** ninguna asignación ni lugar cambia al aplicar. Ni Caja (I5: sin `cash_movements`), ni sagrados, ni
`inv_productos`, `inv_movimientos`, conteos o funciones existentes. `anon`: nada. Sin `pg_net`. Nada de costo, proveedor
ni stock en ninguna respuesta.

## 2. Lecturas previas en prod (solo lectura)

- `select max(version) from supabase_migrations.schema_migrations` ≥ 249 (247 y 249 aplicadas).
- `select count(*) from inv_producto_lugar where activo and origen_id is not null` (= propuestas que se van a crear).

## 3. Prueba en staging (11-dic, transacción descartada)

`python3 scripts/sql/251_pruebas.py --mutaciones --min` por el conector, sobre staging con 244 + 247 + 249 y los datos de
la planilla: **13/13** casos y **11/11 mutaciones muerden**; rollback probado en la misma corrida. P2: `inv_ubicar_estado`
de santa-teresa (barra 87 por confirmar + 2 sin ubicar; cocina 43 + 2) en **~12 ms** las dos áreas.
En staging la 251 NO está aplicada (todo terminó en ROLLBACK).

## 4. Humo después

Ledger con 1 fila 251; las tres tablas vacías salvo las propuestas importadas (= la cuenta del §2);
`inv_producto_lugar` con las mismas filas que antes; `inv_ubicar_estado` responde como owner en las dos áreas.

## 5. Propuestas de los «sin mapear» (paso aparte, firma aparte)

`select public.inv_ubicar_proponer('<local>', '<área>', '<plan>')` con un plan `[{producto_id, lugar, origen_id}]`
(lugar por nombre). Repetible. Lo arma una persona o un script a partir de `sin-mapear.json` de la C4 (no incluido en
este PR).

## 6. Vuelta atrás

`scripts/sql/251_rollback.sql` (se para si ya hay decisiones de los jefes; se fuerza con `set r251.forzar = 'si'` después
de exportarlas) y, en el mismo momento, el PR que saca el `.sql` de `main`. Las asignaciones hechas con la pantalla quedan
en `inv_producto_lugar` (son configuración real, como las de «Lugares»).

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién | Resultado |
|---|---|---|---|
| | | | |
