# Pase a PROD de la mig 255 (Ventas v2, A-001: mix y tapas por persona) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (dos columnas nuevas, carga inicial por familia y código) y una lectura nueva para
gerencia. No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR. Sin dinero: no toca venta neta,
caja, propinas ni sagrados.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: después de la 252 (prod al 11-dic: ledger
254). La guarda compara el md5 vivo de las tres funciones que reemplaza; si alguna cambió, para sin tocar nada.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente de esquema, permisos y el SQL independiente del criterio 2). Validación física: sí («Productos», «Equipo»,
«Mi Rendimiento» y «Ajustes → Catálogo»).

## 1. Qué pasa y qué no

**Pasa:**
- `pos_familias.clase_mix` y `pos_producto_ajustes.clase_mix` (nullables; tapa · roll · nigiri_sashimi · combo · plato ·
  mediodia · sin_clase). Carga: familias 2 tapa, 3 roll, 16 plato, 29 mediodía (santa-teresa); por código, en
  `pos_producto_ajustes`: 4 de la familia 2 a «sin clase» (extras y orden de arroz), 20 de la familia 3 a nigiri/sashimi
  (16 activos + 4 nigiris viejos de ene-2025), 4 combos a «combo» (su «rinde» = 2 no cambia) y 10 de la familia 29 a «sin
  clase» (su extra y 9 bebidas viejas del menú de mediodía). Solo si el código sigue en esa familia. El check «algo
  cargado» de los ajustes suma la clase.
- `pos_producto_ajuste_guardar` de 5 argumentos (nueva); la de 4 conserva la clase guardada; `pos_catalogo_productos`
  suma la clase al final de sus arreglos y la lista `clases_mix`.
- `pos_ventas_mix(local, desde, hasta)` (nueva, `authenticated`; owner, contador y manager de su local; hasta 401 días).
- `pos_mi_rendimiento_equipo` (194) suma `tapas` (N5–N7 propios, del local y del equipo solo con 4 o más personas).
- Internas sin EXECUTE para la API: `_pos_mix_facturas` (sin security definer: se inlinea en quien la llama) y
  `_pos_mix_tapas_equipo`.

**No pasa:** ninguna venta, cierre, propina ni sagrado cambia; I5: no escribe `cash_movements`; `pos_ndf_*`, la 190, la
193 y `pos_ventas_productos` igual; `anon`: nada nuevo; sin `pg_net`.

## 2. Lecturas previas en prod (solo lectura, 11-dic, ledger 254)

| Función | md5 de `prosrc` (= repo = staging) |
|---|---|
| `pos_producto_ajuste_guardar(text,text,integer,text)` (198) | `06fd3948f72be7de6389eeb9045b2b9a` |
| `pos_catalogo_productos(text)` (198) | `7be28c58ee3732346d23eb05a38df968` |
| `pos_mi_rendimiento_equipo(text,date,date)` (194) | `7a132c505fd5ac466baf2262fe1a0ffb` |

Los 38 códigos de la carga inicial están en prod y en staging en las familias esperadas (lectura del 11-dic).
Antes de aplicar, repetir: `select max(version) from supabase_migrations.schema_migrations` (≥ 254) y los tres md5.

## 3. Cuentas divididas (spec §6)

Medido en staging (copia de prod, 90 días de salón): ninguna factura comparte «mesa + pedido + jornada»; las partes de
una cuenta dividida llegan **sin pedido** (337 de 1811 facturas de salón) y cada una con su parte del pax (1, 1, 2…).
La llave no junta nada: se aplica la regla de respaldo de la spec (una mesa = una factura; las facturas sin pax quedan
fuera de N1) y el bloque dice cuántas facturas sin pax no tienen pedido.

## 4. Prueba en staging (11-dic, `hwiatgicyyqyezqwldia`, ledger 254)

`scripts/sql/255_pruebas.sql` (con `255_pruebas.py --mutaciones --todo --en-base --min`) en UNA transacción descartada:
**16/16 casos**, **12/12 mutaciones muerden**, rollback probado (las tres funciones vuelven al md5 de antes; sin
columnas; los ajustes como estaban). Cuadre (criterio 1): 90 días reales, Σ clases + sin clase + incluidas = 13 173 =
unidades de salón de `pos_ventas_productos`. Paridad (criterio 3): `pos_ventas_resumen`, `pos_ventas_productos` y
`pos_mi_rendimiento_equipo` (sin `tapas`) dan el mismo md5 antes y después. Criterio 6 (23–29 nov): por jornada y turno
de caja, las cuentas cruzadas a mano con los lotes de la 190 coinciden (p. ej. 23-nov noche 23 · mañana 4). La 255 NO
quedó aplicada en staging.

**P2** (staging = volumen de prod; 10 327 facturas de salón por año): `pos_ventas_mix` 31 d 0,14 s · 90 d 0,3 s · 365 d
2,7–3,3 s · 400 d 2,3–3,2 s (tope 401 días: dos años pasaban los 8 s) · `pos_mi_rendimiento_equipo` 90 d 0,6–1,2 s
(antes 0,6–1,0 s); salonero 0,2 s.

**Ronda 2 (11-dic, verificador):** «Mis tapas» ahora sale de **una** lectura: `tapas.antes` (mi período anterior del
mismo largo) viene en la misma llamada a `pos_mi_rendimiento_equipo`, solo con períodos de menos de 200 días; la
pantalla ya no pide el período anterior aparte. Medido en staging (transacción descartada, misma corrida, cifras
ruidosas): 401 d, antes 2 lecturas 5,2 s + 4,0 s, ahora 1 lectura 5,4 s (otra corrida: 4,3 s + 1,2 s → 2,2 s);
90 d, antes 0,6 s + 0,8 s, ahora 1,2 s. La lógica de N5–N7 no cambió (caso 09 de la batería con `antes`: pasa). La
255 de staging (aplicada por el verificador) tiene la `_pos_mix_tapas_equipo` de la ronda 1: **reaplicar**.

**Período para el criterio 2 (SQL independiente, lo escribe el verificador):** santa-teresa, **2026-11-01 a
2026-11-30**, turno «Todo»: N1 por clase sobre las facturas de salón C con personas, sin dueños, regalías totales ni
menú cerrado, día y turno de la caja.

## 5. Humo después

`select pos_ventas_mix('santa-teresa', <ayer>, <ayer>)` como owner (con JWT, `begin read only`): `turnos` con mesas y
`cuadre` = unidades de salón de `pos_ventas_productos` del mismo día. Catálogo: `pos_catalogo_productos` trae 10
elementos por producto. Mi Rendimiento de un salonero: trae `tapas`. «Resumen» y «Productos» con las mismas cifras de
antes.

## 6. Criterios de parada y vuelta atrás

Si la guarda para (md5 distinto), si el humo no cuadra o si alguna cifra de «Resumen» cambia: se para y se avisa.
Vuelta atrás: `scripts/sql/255_rollback.sql` (firma) **y**, en el mismo momento, un PR que revierte el **código** de la
app (las pantallas que leen la 255). El `.sql` de la 255 **se queda** en `main` (regla 10 / R14): el rollback no toca el
ledger, así que la fila 255 sigue y Branching no la reaplica. Se pierde la clase cargada (configuración, no venta).

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | dueño | firma sobre el SHA (pendiente) |
