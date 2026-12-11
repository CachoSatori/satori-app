# Pase a PROD de la mig 254 (Inventario: quién cuenta, no pisar lo aprobado, «Pedir reconteo») — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema (tres columnas nuevas y vacías) y permisos (quién cuenta). No se mergea ni se aplica
sin su firma por chat sobre el SHA de cabeza del PR. Objetivo: firmado antes del **lunes 14-dic a la apertura** (primer
conteo real).

Vía: **merge → Branching** (regla 1; sin Edge, sin secretos, sin cron). Orden: **después de la 244, 247 y 249** (prod
al 11-dic: ledger 253). La guarda compara el md5 vivo de las siete funciones que reemplaza; si alguna cambió, para sin
tocar nada. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma sobre el SHA, Gate verde;
verificador independiente de esquema y permisos). Validación física: sí (pantallas «Aparatos» y «Ver conteos»).

## 1. Qué pasa y qué no

**Pasa:**
- `_inv_puede_contar_area(local, área)` (nueva, sin EXECUTE para nadie): con sesión cuentan owner, manager del local y
  jefe vigente del área (`_inv_puede_configurar`) o quien es del área por su rol (barra ← barman, barback; cocina ←
  cocina). Nunca contador (aunque tenga marca de jefe) ni proveedor.
- `_inv_puede_contar(local)` = cuenta alguna área (la leen `inv_conteo_vez_pasada` y `_inv_ve_vez_pasada`, sin cambios).
- `inv_conteo_catalogo` decide por área; `inv_conteo_enviar` pasa solo las áreas de la sesión y frena un lugar de otra
  área con su motivo («no contás cocina en este local…»).
- `_inv_conteo_guardar`: un envío nuevo para un lugar y fecha con envío vigente APROBADO se rechaza (P0001) salvo reconteo
  pedido. El aparato sin sesión sigue limitado a las áreas de su código.
- `inv_conteo_pedir_reconteo(envío, motivo)` (nueva, `authenticated`): owner o manager del local; envío vigente de la app
  con la fecha abierta; motivo de 3 a 200 letras; repetir no cambia el primero. Columnas `inv_conteo_envios.reconteo_motivo
  / _por / _en` (check «las tres o ninguna»).
- `inv_conteo_aprobar` no aprueba un envío SIN aprobar con reconteo pedido (se aprueba el nuevo). `_inv_conteo_catalogo`
  e `inv_conteo_revision` muestran el reconteo.

**No pasa:** ningún dato cambia (prod al 11-dic: 0 envíos, ninguna área habilitada). Ningún pago, cierre, propina ni
sagrado; I5: no escribe `cash_movements`; no toca `inv_productos` ni `inv_movimientos`. `anon`: nada nuevo. Sin `pg_net`.
Grok 421/422 (Caja, Baja) no van en esta migración.

## 2. Lecturas previas en prod (solo lectura, 11-dic con ledger 253)

md5 sin espacios del cuerpo vivo (iguales al repo y a staging):

| Función | md5 |
|---|---|
| `_inv_puede_contar` (244) | `eaf34a360458762fcd2b8227231fa15a` |
| `inv_conteo_catalogo` (244) | `0403a87b836bb7bb547c0ae69af05c7b` |
| `inv_conteo_enviar` (244) | `7111e7a94bdad1f84b2b8d5e383b3712` |
| `_inv_conteo_guardar` (247) | `ab6f49c86004211b3a7991a25c7ab039` |
| `_inv_conteo_catalogo` (247) | `97b73a2092acbbc2f7142eea1bec52b8` |
| `inv_conteo_aprobar` (247) | `6bdffdd0786c8028a294454ea6aee6ee` |
| `inv_conteo_revision` (249) | `0971c392e15275b0b666ac7567cf2a77` |

Antes de aplicar, repetir: `select max(version) from supabase_migrations.schema_migrations` (≥ 253) y
`select count(*) from inv_conteo_envios` (si ya hay envíos el día del pase, siguen igual: ninguna fila cambia).

## 3. Prueba en staging (11-dic, `hwiatgicyyqyezqwldia`, ledger 252)

`scripts/sql/254_pruebas.sql` (armado con `254_pruebas.py --mutaciones --todo --en-base --min`) en UNA transacción
descartada: **14/14 casos**, **13/13 mutaciones muerden** (12 en la corrida completa + `vuelve_regla_244`, `contador_cuenta`
y `jefe_no_cuenta` en una segunda corrida sobre los casos 01–03 con el contador marcado «Jefe de Barra»), rollback probado
(las siete funciones vuelven al md5 de prod; las columnas con reconteos se quedan). La 254 NO quedó aplicada en staging.

**P2** (lugar de 211 productos, 62 semanas de envíos aprobados = 13 082 líneas): catálogo 7 ms · envío de 211 líneas
127 ms · aprobar 3 ms · rechazo de un envío sobre lo aprobado 14 ms · pedir reconteo 1 ms · revisión 3 ms. Prod hoy: 0
envíos (el chequeo nuevo usa el índice único lugar + fecha de la 244).

## 4. Humo después

- `to_regprocedure('public.inv_conteo_pedir_reconteo(uuid,text)')` y `('public._inv_puede_contar_area(text,text)')` existen.
- `has_function_privilege('anon', 'public.inv_conteo_pedir_reconteo(uuid,text)', 'execute')` = false;
  `has_function_privilege('authenticated', 'public._inv_puede_contar_area(text,text)', 'execute')` = false.
- Tres columnas `reconteo_*` en `inv_conteo_envios`, vacías. `count(*)` de `inv_conteo_envios` = el de antes.
- Con el JWT del contador real en `begin read only … rollback` (regla 4): `inv_conteo_catalogo(local, 'barra')` → 42501.

## 5. Criterios de parada

La guarda falla (md5 distinto o falta una ayudante) · el humo no da · cualquier error de Branching. Se para y se avisa.

## 6. Vuelta atrás

`scripts/sql/254_rollback.sql`: vuelve los siete cuerpos de prod (md5 de la tabla de arriba), saca las dos funciones
nuevas y borra las columnas SOLO si están vacías (con reconteos pedidos se quedan: es el rastro). Con la fila 254 en el
ledger de prod, la vuelta atrás va como migración nueva (regla 10). Ojo: con la 244 de vuelta, el contador vuelve a
poder contar y un envío nuevo vuelve a pisar uno aprobado.

## 7. Firma y bitácora

| Fecha y hora (-06:00) | Qué | Quién |
|---|---|---|
| | | |
