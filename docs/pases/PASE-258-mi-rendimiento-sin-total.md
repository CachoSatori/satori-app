# Pase a PROD de la mig 258 (Mi Rendimiento: el personal ve promedios, no su venta total) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** permisos de lectura de ventas (el personal deja de leer facturas) y una función nueva. No se
mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR. Sin dinero: no toca venta neta, caja, propinas
ni sagrados; no escribe nada.

Decisión de origen: dueño, 12-dic (pop-up), alcance **«pantalla + base»**: el salonero no ve su venta total en colones en
ningún lado de Mi Rendimiento y la base no se la manda; owner, manager (su local) y contador, igual que hoy; el «Ver
como» del owner muestra exactamente lo que ve el salonero; el ranking pasa a «venta por persona».

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: después de la 257 (prod al 12-dic: ledger
257). La guarda compara el md5 vivo de las tres funciones que reemplaza; si alguna cambió, para sin tocar nada.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente de permisos y esquema). Validación física: **sí** (lo ve el personal: Mi Rendimiento con un salonero y el
«Ver como» del owner). **El código de la app y la migración van juntos en el mismo merge** (ver §6: sin la 258 el
personal ve «No se pudieron leer las ventas del PoS»; con la 258 y sin el código nuevo, el personal ve «sin ventas»).

## 1. Qué pasa y qué no

**Pasa:**
- `pos_ventas_tickets_rango` y `pos_ventas_lineas` (252): se va la rama del personal que agregó la 191 (salonero,
  barman, barback, runner, cocina → 0 filas). Owner, contador y manager (sus locales): letra por letra la 252. Solo
  Mi Rendimiento las llamaba como personal (las demás pantallas que las usan son de gerencia).
- `pos_mi_dias(local, desde, hasta, empleado)` nueva (`authenticated`; `anon` nada): MIS días (facturas de salonero de
  mis logins del local, misma regla de neta que `pos_rend_base`) en promedios redondeados a ₡100 (venta de salón por
  persona; por ítem solo los días sin personas; ticket por ítem; prom/plato; prom/bebida), personas, unidades y
  productos en unidades. Hasta 411 días. `empleado` («Ver como»): solo owner; devuelve lo mismo que ese empleado.
- `pos_mi_rendimiento_equipo` (255): `ranking` por venta por persona entre quienes llegan a la muestra mínima de PAX
  (la de «Equipo»: 30, no más de 10 por día); `ranking_motivo` (`muestra_chica` · `grupo_chico`) y `muestra_min`;
  `mi_posicion.ventas` solo para gerencia. Lo demás, letra por letra la 255.

**No pasa:** ninguna venta, cierre, propina ni sagrado cambia; I5: no escribe `cash_movements`; Ventas v2 de gerencia
igual (paridad: facturas del owner y el resto de `pos_mi_rendimiento_equipo` con el mismo md5 antes y después); sin
`pg_net`.

**Qué se puede despejar (y qué no):** venta por persona × personas da la venta de salón aproximada (±₡50 por persona y
por día, por el redondeo) — lo aceptado por el dueño («venta por persona redondeada está bien»). Lo mismo el ICP con la
propina generada. Nunca la venta exacta: la base ya no manda facturas, líneas con monto ni ningún monto sin dividir.

## 2. Lecturas previas en prod (solo lectura, 12-dic, ledger 257)

| Función | md5 de `prosrc` (= repo = staging) |
|---|---|
| `pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)` (252) | `33113a810b8eac988b99a0b58796d347` |
| `pos_ventas_lineas(uuid[],integer,integer)` (252) | `bf1a8f62c13d81b6f575c669789f0dfb` |
| `pos_mi_rendimiento_equipo(text,date,date)` (255) | `0d562b2c393d64bc335f2d5e6a5958ea` |

`pos_mi_dias` no existe en prod. Antes de aplicar, repetir: `select max(version) from supabase_migrations.schema_migrations`
(= 257) y los tres md5.

## 3. Prueba en staging (12-dic, `hwiatgicyyqyezqwldia`, ledger 257)

`scripts/sql/258_pruebas.sql` (armado con `258_pruebas.py --armar --min`) en UNA transacción descartada, con JWT simulado
por rol: **11/11 casos**, **9/9 mutaciones muerden** (personal_lee_facturas, personal_lee_lineas, dias_manda_venta,
dias_sin_redondeo, salon_item_siempre, ver_como_cualquiera, dias_de_todos, ranking_sin_muestra, ventas_al_personal),
rollback probado (las tres funciones vuelven al md5 de la 252/255, sin `pos_mi_dias`, el salonero vuelve a leer sus 3
facturas). La 258 NO quedó aplicada en staging.

Casos: 01 personal 0 facturas y 0 líneas; owner, contador y manager 7 · 02 columnas fijas de `pos_mi_dias`, sin la venta
(240 000 no aparece) · 03 día sin personas (salón por ítem; 19 050 / 10 000 / 9 050 no aparecen; prom/plato 4 525 →
4 500) · 04 «Ver como» del owner = lo del salonero; salonero, manager, contador y anon no · 05 cada uno lo suyo; rango >
411 días rechazado · 06 ranking 2.º de 4 en venta por persona (por venta habría sido 4.º de 5) · 07 debajo de la muestra
sin posición; `mi_posicion.ventas` solo gerencia · 08 paridad de gerencia y caja sin tocar · 09 P2 · 10 rollback.

**P2** (staging = volumen de prod; 13 622 facturas del local en 400 días): `pos_mi_dias` 400 días del salonero con más
facturas (207 días con venta) **1,1–1,3 s** (lo que pide la pantalla al abrir; antes el personal bajaba sus facturas y
líneas en páginas de 1000). `pos_mi_rendimiento_equipo` 401 días 5,7–6,1 s (la pantalla la pide por semana, mes o el
período elegido; el cambio de la 258 suma solo el CTE del ranking sobre las filas por persona ya calculadas).

## 4. Humo después

Con JWT, `begin read only` … `rollback`: (a) salonero real: `pos_ventas_tickets_rango('santa-teresa', ayer, hoy)` → 0
filas; `pos_mi_dias('santa-teresa', hoy − 30, hoy)` → filas sin columnas de monto total; (b) owner:
`pos_ventas_tickets_rango` igual que antes (mismo conteo); `pos_mi_dias(…, <id de ese salonero>)` = lo de (a);
(c) manager: `pos_mi_rendimiento_equipo` del mes trae `mi_posicion.ventas`; el salonero, no. En la app: Mi Rendimiento
de un salonero abre con sus promedios (sin franja de error).

## 5. Qué validar en el piso

1. Con el usuario de un salonero: «Mi evolución» sin fila «Ventas»; «Venta por persona», «Personas», «Ticket / ítem»,
   «Bebidas / PAX», «ICP» como siempre (pueden diferir de Ventas en unas decenas de colones por el redondeo).
2. «Resumen»: «#N de M en venta por persona» (o el aviso de la muestra mínima).
3. «¥ Propinas»: «Mi ICP» con «₡… de propina electrónica generada», sin «₡… ventas».
4. Owner → «Ver como» ese salonero: lo mismo que vio el salonero. Owner/manager en su propia vista: la fila «Ventas» y
   «generado / ventas», como antes.

## 6. Criterios de parada y vuelta atrás

Si la guarda para (md5 distinto), si el humo no cuadra o si gerencia ve otra cosa en Ventas: se para y se avisa.
Vuelta atrás: `scripts/sql/258_rollback.sql` (firma; deja las tres funciones con el md5 de la 252/255 y borra
`pos_mi_dias`; se verifica solo con su huella) **y**, en el mismo momento, un PR que revierte el **código** de la app
(la pantalla del personal lee `pos_mi_dias`: sin ella, el personal ve la franja «No se pudieron leer las ventas del
PoS» hasta el revert). El `.sql` de la 258 **se queda** en `main` (regla 10 / R14). No hay datos que perder.

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | dueño | firma sobre el SHA (pendiente) |
