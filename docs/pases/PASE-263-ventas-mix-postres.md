# Pase a PROD de la mig 263 (Ventas v2: clase «Postres» en el mix y postres por salonero) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO (12-dic, pop-up):** sumar «Postres» al mix por persona de la 255 y, por salonero, «Postres cada
10 productos» igual que las tapas. Es esquema (checks de `clase_mix`, carga de una familia) y cambio de cinco funciones de
lectura: no se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR. Sin dinero: la clase solo
agrupa unidades; no toca venta neta, caja, propinas ni sagrados.

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Prod al 12-dic: ledger 261 (la 261 es el #536; la 262 es
de otro agente; la 263 entra mientras sea mayor que la última aplicada). La guarda compara el
md5 vivo de las cinco funciones que reemplaza y los dos checks; si algo cambió, para sin tocar nada.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde; verificador
independiente de esquema y privacidad). Validación física: sí («Productos → Mix por persona», «Equipo de Ventas»,
«Mi Rendimiento» y «Ajustes de Ventas → Catálogo»).

## 1. Qué pasa y qué no

**Pasa:**
- Los checks `pos_familias_clase_mix_chk` y `pos_producto_ajustes_clase_mix_chk` suman `postre`.
- Carga: la familia 4 de santa-teresa (postres del PoS) pasa a `clase_mix = 'postre'`, **solo si hoy no tiene clase**
  (por local y número de familia; ningún código ni nombre). En prod ningún código de esa familia tiene clase propia
  (lectura del 12-dic): los 6 productos de la familia la heredan.
- `pos_producto_ajuste_guardar` (5 arg.) acepta `postre`; `pos_catalogo_productos` la suma a `clases_mix` (antes de
  `sin_clase`). Lo demás, letra por letra la 255.
- `_pos_mix_facturas` (interna) suma **al final** `u_postre` e `i_postre`: cambia su tipo de retorno, así que se borra y se
  crea (nada depende de ella en el catálogo de Postgres: es `sql` inlineada en las dos de abajo, que se reemplazan en la
  misma transacción).
- `pos_ventas_mix`: `postre` en `clases`; por turno `mesas_con_postre` y `u_postre`; por grupo `postre` e `i_postre`; por
  salonero-día dos valores más **al final** del arreglo. El cuadre ya agrupaba por clase: lo que antes caía en
  `sin_clase` ahora es el balde `postre` (la suma no cambia).
- `_pos_mix_tapas_equipo` (interna, misma firma): N8 = postres cada 10 productos de comida, N9 = % de mesas con postre;
  en lo mío, «antes», el local y promedio/mediana del equipo **solo con 4 o más personas** (la regla de la 194).

**No pasa:** `pos_mi_rendimiento_equipo` **no se toca** (la 261, #536, la dejó con 4 argumentos para «Ver como»): la 263
solo exige que exista y que todas sus versiones sigan llamando a `_pos_mix_tapas_equipo(p_local, p_desde, p_hasta, v_yo,
k_min)`.
Ninguna venta, cierre, propina ni sagrado cambia; no escribe `cash_movements`; `pos_ndf_*`, la 190, la 193 y
`pos_ventas_productos` igual; `anon`: nada nuevo; sin `pg_net`. «Principal» (plato, mediodía o combo) no cambia.

## 2. Lecturas previas en prod (solo lectura, 12-dic, ledger 261; la 261 no cambió ninguna de las cinco)

| Función | md5 de `prosrc` (= repo = staging) |
|---|---|
| `pos_producto_ajuste_guardar(text,text,integer,text,text)` (255) | `1531f88774182b5751d7cb9e087882d1` |
| `pos_catalogo_productos(text)` (255) | `cbd85e800ac810826aa6c8459eaa7b31` |
| `_pos_mix_facturas(text,date,date)` (255) | `935a6bca7c7a814fbcdee8a1f29f1f73` |
| `pos_ventas_mix(text,date,date)` (255) | `695f1d603a11705ee0cc9fbc1849ae98` |
| `_pos_mix_tapas_equipo(text,date,date,text[],integer)` (255) | `01e021037505548935f5313098281016` |

Checks de `clase_mix`: los de la 255 (sin `postre`). `_pos_mix_facturas` sin dependencias en `pg_depend`. Familia 4 de
santa-teresa: categoría comida, sin clase. Antes de aplicar, repetir: `select max(version) …` (≥ 261) y los cinco md5.

## 3. Prueba en staging (12-dic, `hwiatgicyyqyezqwldia`)

Primera corrida con staging en 257; **segunda con staging en 261** (con la 260 y la 261, como prod), resultado abajo.
Los cinco md5 de staging = prod. **Segunda corrida (ledger 261):** 14/14 casos, con el nuevo **07b** («Ver como» del owner con `p_empleado` = exactamente las tapas y postres que recibe el salonero), mismas 6 mutaciones que muerden; P2 `pos_ventas_mix` 365 d 8,6 → 4,1 s, Mi Rendimiento 90 d 1,9 → 1,2 s. La guarda de Mi Rendimiento ahora mira todas sus versiones (la 261 la dejó con 4 argumentos). La vuelta atrás no se repitió: la 261 no cambió ninguna de las cinco funciones ni los checks.

Primera corrida: `scripts/sql/263_pruebas.sql` en UNA transacción descartada: **13/13 casos** de la batería y **6/6 mutaciones
muerden** (sin carga → caen 01–08; N8 con tapas → 07; postres incluidas como vendidas → 03–05; orden del arreglo de
saloneros → 05; sin la regla de 4 → 08; catálogo sin postre → 02). Paridad con noviembre real de staging:
`pos_ventas_resumen` y `pos_ventas_productos` igual md5; cuadre total igual y `sin_clase` de antes = `sin_clase` +
`postre` de después; turnos y grupos de la 255 iguales clave por clave; Mi Rendimiento igual salvo N8/N9 en `tapas`;
`cash_movements` igual. Vuelta atrás probada aparte (otra transacción descartada, con la 263 simulada y dos ajustes con
postre): las cinco funciones vuelven al md5 de la tabla, familias y checks como antes, permisos iguales, el ajuste que
existía solo por la clase se borra y el que tenía «rinde» 2 queda sin clase. Además, el contrato
`ventasMix.contrato263.test.ts` comprueba en el gate que los cuerpos del rollback tienen exactamente los md5 de la guarda.
La 263 NO quedó aplicada en staging.

**P2** (staging ≈ volumen de prod): `pos_ventas_mix` 365 días 7,9 s en frío antes de la 263 (caché vacía) → 3,3 s
después; `pos_mi_rendimiento_equipo` 90 días 1,7 s → 1,1 s. Las cifras son ruidosas (misma transacción, caché que se
calienta); la 263 agrega dos sumas por factura y no cambia el plan.

## 4. Humo después

`select pos_ventas_mix('santa-teresa', <ayer>, <ayer>)` como owner (JWT, `begin read only`): `clases` termina en
`postre`; `saloneros` con 10 valores; `cuadre` suma lo mismo que antes del pase para el mismo día. Catálogo:
`clases_mix` con `postre`; la familia 4 con clase `postre`. Mi Rendimiento de un salonero: `tapas.yo` trae `n8` y `n9`.
«Resumen» y «Productos» con las mismas cifras de antes.

## 5. Criterios de parada y vuelta atrás

Si la guarda para (md5 o check distinto), si el humo no cuadra o si alguna cifra de «Resumen» cambia: se para y se avisa.
Vuelta atrás: `scripts/sql/263_rollback.sql` (firma) **y**, en el mismo momento, un PR que revierte el **código** de la
app. El `.sql` de la 263 **se queda** en `main` (regla 10 / R14). Se pierde la clase `postre` cargada (configuración, no
venta): los ajustes que existían solo por esa clase se borran; los demás quedan con la clase de su familia.

## 6. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | dueño | firma sobre el SHA (pendiente) |
