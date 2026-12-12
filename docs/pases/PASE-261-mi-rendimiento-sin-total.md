# Pase a PROD de la mig 261 (antes 258) (Mi Rendimiento: el personal ve promedios, no su venta total) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** permisos de lectura de ventas (el personal deja de leer facturas) y una función nueva. No se
mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR. Sin dinero: no toca venta neta, caja, propinas
ni sagrados; no escribe nada.

Decisión de origen: dueño, 12-dic (pop-up), alcance **«pantalla + base»**: el salonero no ve su venta total en colones en
ningún lado de Mi Rendimiento y la base no se la manda; owner, manager (su local) y contador, igual que hoy; el «Ver
como» del owner muestra exactamente lo que ve el salonero; el ranking pasa a «venta por persona».

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: después de la 260 (renumerada desde la 258 el 12-dic porque la 260 entró antes a main; R16). Antes del pase,
re-leer el ledger de prod y los md5 de la §2: si la 260 o cualquier otra tocó estas funciones o políticas, la guarda para. La guarda compara el md5 vivo de las tres funciones que reemplaza; si alguna cambió, para sin tocar nada.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente de permisos y esquema). Validación física: **sí** (lo ve el personal: Mi Rendimiento con un salonero y el
«Ver como» del owner). **El código de la app y la migración van juntos en el mismo merge** (ver §6: sin la 261 el
personal ve «No se pudieron leer las ventas del PoS»; con la 261 y sin el código nuevo, el personal ve «sin ventas»).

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

- **H1 del verificador (decisión del dueño 12-dic):** la política `ventas_dias_read` (tabla vieja del xls con la venta
  por día de CADA salonero, ene–oct 2026; la leía cualquier rol activo) pasa a owner, manager y contador. La tabla no
  tiene local: el manager la sigue leyendo entera, como hoy. La app ya no la lee (grep en `main`: solo comentarios;
  `monthly-report` tampoco). `ventas_hist` (totales del local, sin personas) no se toca.
- **H3 (decisión del dueño 12-dic):** «Ver como» del owner a alguien del personal = EXACTAMENTE su vista.
  `pos_mi_rendimiento_equipo(local, desde, hasta, empleado)` y `pos_mi_competencia(local, comp, empleado)` (las firmas
  viejas de 3 y 2 argumentos se borran; con el default la app llama igual): `empleado` solo owner, con las claves de ese
  empleado (`_pos_rend_yo_de`, interna) y la vista del personal (sin `mi_posicion.ventas`). La pantalla, en «Ver como» a
  alguien del personal, pide todo a la base con su id (ranking, local, «Tu lugar en el equipo», competencias).

**No pasa:** ninguna venta, cierre, propina ni sagrado cambia; I5: no escribe `cash_movements`; Ventas v2 de gerencia
igual (paridad: facturas del owner y el resto de `pos_mi_rendimiento_equipo` con el mismo md5 antes y después); sin
`pg_net`.

**Qué se puede despejar (H2, ACEPTADO por el dueño el 12-dic):** medido por el verificador en staging con un salonero
real (nov-2026, 21 días): Σ(venta por persona × personas) da **su venta de salón del mes con ~0,009 % de error**, y
Σ(ticket por ítem × ítems) su venta total con ~0,135 %. Los redondeos de cada día se compensan (la cota teórica de ±₡50 por
persona y día es ~30 veces el error real). Con una hoja de cálculo, el salonero puede reconstruir su total del mes. El
dueño lo aceptó: **el objetivo es no MOSTRAR el total, no esconderlo**. Lo mismo el ICP % con la propina generada
(±0,5 %). La base ya no manda facturas, líneas con monto, filas de `ventas_dias` ni ningún monto sin dividir.

## 2. Lecturas previas en prod (solo lectura, 12-dic, ledger 257)

| Función | md5 de `prosrc` (= repo = staging) |
|---|---|
| `pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer)` (252) | `33113a810b8eac988b99a0b58796d347` |
| `pos_ventas_lineas(uuid[],integer,integer)` (252) | `bf1a8f62c13d81b6f575c669789f0dfb` |
| `pos_mi_rendimiento_equipo(text,date,date)` (255) | `0d562b2c393d64bc335f2d5e6a5958ea` |
| `pos_mi_competencia(text,text)` (252) | `b355eb2c65659445e1950ce1ed18b6eb` |
| políticas de `ventas_dias` (md5 de `qual\|with_check`) | `ventas_dias_read` `13d7073f682231d8594175d5c46a4d72` · `ventas_dias_write` `dfbdcd7219728284177622f87dbbc526` |

`pos_mi_dias` y `_pos_rend_yo_de` no existen en prod. Antes de aplicar, repetir: `select max(version) from
supabase_migrations.schema_migrations` (= 257), los cuatro md5 y las huellas de las políticas (la guarda las compara).

## 3. Prueba en staging (12-dic, `hwiatgicyyqyezqwldia`, ledger 257)

**Ronda 2 (H1 y H3):** batería con los casos 11 (`ventas_dias`: salonero y barman-tipo 0 filas; owner, manager y
contador todas) y 12 («Ver como»: `pos_mi_rendimiento_equipo` y `pos_mi_competencia` del owner con el id del salonero =
jsonb idéntico al del salonero; salonero y manager con `p_empleado` → 42501): **los casos de la batería pasan** y **13/13
mutaciones muerden** (suma `ver_como_equipo_cualquiera`, `ver_como_equipo_gerencia`, `ver_como_comp_cualquiera`,
`ventas_dias_abierta`). Rollback probado aparte desde el estado de la 261: las cuatro funciones vuelven al md5 de la
252/255 con sus firmas, permisos (ACL) y comentarios; la política vuelve a su huella; sin `pos_mi_dias` ni
`_pos_rend_yo_de`. Nada quedó en staging.

**Ronda 1:**

`scripts/sql/261_pruebas.sql` (armado con `261_pruebas.py --armar --min`) en UNA transacción descartada, con JWT simulado
por rol: **11/11 casos**, **9/9 mutaciones muerden** (personal_lee_facturas, personal_lee_lineas, dias_manda_venta,
dias_sin_redondeo, salon_item_siempre, ver_como_cualquiera, dias_de_todos, ranking_sin_muestra, ventas_al_personal),
rollback probado (las tres funciones vuelven al md5 de la 252/255, sin `pos_mi_dias`, el salonero vuelve a leer sus 3
facturas). La 261 NO quedó aplicada en staging.

Casos: 01 personal 0 facturas y 0 líneas; owner, contador y manager 7 · 02 columnas fijas de `pos_mi_dias`, sin la venta
(240 000 no aparece) · 03 día sin personas (salón por ítem; 19 050 / 10 000 / 9 050 no aparecen; prom/plato 4 525 →
4 500) · 04 «Ver como» del owner = lo del salonero; salonero, manager, contador y anon no · 05 cada uno lo suyo; rango >
411 días rechazado · 06 ranking 2.º de 4 en venta por persona (por venta habría sido 4.º de 5) · 07 debajo de la muestra
sin posición; `mi_posicion.ventas` solo gerencia · 08 paridad de gerencia y caja sin tocar · 09 P2 · 10 rollback.

**P2** (staging = volumen de prod; 13 622 facturas del local en 400 días): `pos_mi_dias` 400 días del salonero con más
facturas (207 días con venta) **1,1–1,3 s** (lo que pide la pantalla al abrir; antes el personal bajaba sus facturas y
líneas en páginas de 1000). `pos_mi_rendimiento_equipo` 401 días 5,7–6,1 s (la pantalla la pide por semana, mes o el
período elegido; el cambio de la 261 suma solo el CTE del ranking sobre las filas por persona ya calculadas).

## 4. Humo después

Con JWT, `begin read only` … `rollback`: (a) salonero real: `pos_ventas_tickets_rango('santa-teresa', ayer, hoy)` → 0
filas; `pos_mi_dias('santa-teresa', hoy − 30, hoy)` → filas sin columnas de monto total; (b) owner:
`pos_ventas_tickets_rango` igual que antes (mismo conteo); `pos_mi_dias`, `pos_mi_rendimiento_equipo` y
`pos_mi_competencia` con `<id de ese salonero>` = lo de (a); `select count(*) from ventas_dias` como salonero → 0, como
owner → todas;
(c) manager: `pos_mi_rendimiento_equipo` del mes trae `mi_posicion.ventas`; el salonero, no. En la app: Mi Rendimiento
de un salonero abre con sus promedios (sin franja de error).

## 5. Qué validar en el piso

1. Con el usuario de un salonero: «Mi evolución» sin fila «Ventas»; «Venta por persona», «Personas», «Ticket / ítem»,
   «Bebidas / PAX», «ICP» como siempre (pueden diferir de Ventas en unas decenas de colones por el redondeo).
2. «Resumen»: «#N de M en venta por persona» (o el aviso de la muestra mínima).
3. «¥ Propinas»: «Mi ICP» con «₡… de propina electrónica generada», sin «₡… ventas».
4. Owner → «Ver como» ese salonero: lo mismo que vio el salonero, pestaña por pestaña (también el ranking, «Tu lugar
   en el equipo» y las competencias). Owner/manager en su propia vista: la fila «Ventas» y
   «generado / ventas», como antes.

## 6. Criterios de parada y vuelta atrás

Si la guarda para (md5 distinto), si el humo no cuadra o si gerencia ve otra cosa en Ventas: se para y se avisa.
Vuelta atrás: `scripts/sql/261_rollback.sql` (firma; deja las cuatro funciones con el md5 y las firmas de la 252/255,
la política de `ventas_dias` como estaba, y borra `pos_mi_dias` y `_pos_rend_yo_de`; se verifica solo con su huella) **y**, en el mismo momento, un PR que revierte el **código** de la app
(la pantalla del personal lee `pos_mi_dias`: sin ella, el personal ve la franja «No se pudieron leer las ventas del
PoS» hasta el revert). El `.sql` de la 261 **se queda** en `main` (regla 10 / R14). No hay datos que perder.

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | dueño | firma sobre el SHA (pendiente) |
