# Pase a PROD de la mig 228 `inv_menores_224_aviso_asociar` (menores de la 224 · Grok 325 · Grok 326) — SIN FIRMA

Formato de `PASE-224`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: cola #51 (menores del verificador de la 224, 4-dic), #52 (Grok 325) y #53 (Grok 326). Rama
`claude/menores-224-325-326`. Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre
el SHA de cabeza del PR, Gate verde, batería + mutaciones + P2 en staging por la sesión de CC del dueño —regla 14, §8—,
verificador independiente —esquema y permisos—).

**Numeración:** 225 (#457) y 226 (#459, era 223) están en PRs abiertos; la 227 queda para el ítem 42 (otro PR): **228**.
Branching rechaza una versión menor que la última aplicada: si alguna de 225–227 entra DESPUÉS de la 228, se renumera ella.
**La 226 (#459) reemplaza `inv_compras_sincronizar`:** por eso la guarda de la 228 no mira su md5, solo que siga tomando el
candado `inv-sync:` (lo hace, en la 218 y en la 226). Entran en cualquier orden.

## 1. Qué pasa y qué no
`CREATE OR REPLACE` de 5 funciones, mismas firmas, mismos grants y dueños. **Ninguna tabla, ningún dato.**

| Función (mig de origen) | Qué cambia | Por qué |
|---|---|---|
| `inv_producto_reasignar` (224) | Frena (22023, también en la vista) un origen **inactivo y sin reglas vigentes**. Toma `inv-sync:<local>` **antes** del `FOR UPDATE` de los dos artículos | 224-1 y 224-2 |
| `inv_producto_reasignacion_deshacer` (224) | `inv-sync:` antes del `FOR UPDATE` | 224-2 |
| `_inv_regla_a_activo` (trigger S4 de la 224) | Toma `inv-sync:<local de la regla>` antes de su `FOR SHARE` del artículo | 224-2 (el resolver entra por acá) |
| `aviso_marcar_visto` (220) | `least(p_hasta, now())`; una marca vieja en el futuro baja a `now()` en el próximo «Visto»; nunca baja de lo ya visto; `p_hasta` null → 22023 (como la 220; ronda 2: pasa a plpgsql, sigue INVOKER) | Grok 325 |
| `inv_asociar_igual_registrar` (222) | La línea tiene que estar **asociada a ese artículo** (regla vigente local + emisor + llave → producto; si no, 22023). **Idempotente:** misma línea, artículo y aviso → `ya_estaba` con la fila de antes (candado `inv-asociar-igual:`) | Grok 326 |

- **224-1 (el caso):** el pase de la 217 deja X inactivo con sus reglas dadas de baja. Pasar X a otro le cambiaba
  `actualizado_en`; el deshacer de la 217 devolvía la regla (vigente) pero no reactivaba X (mira ese `actualizado_en`): una
  regla vigente en un inactivo. Pasar un inactivo sin reglas no movía nada: no se pierde ningún uso. Inactivo **con** reglas
  sigue pasando (224 caso 9c). Desde la pantalla no se llega (el botón sale solo en activos): era un caso por API.
- **224-2 (el orden común):** candados de llave `inv-regla:` → `inv-sync:<local>` → filas de `inv_productos`. La 217 (pasar
  lo anterior y su deshacer) toma `inv-sync:` y después escribe artículos: con el orden viejo de la 224 había deadlock (40P01;
  reproducido en local, §4). Sin tocar la 217 ni el resolver (208).
- **Límite que queda (pre-existente, 208 ↔ 217, no lo abre la 224):** `inv_linea_resolver` da de baja la regla vieja de su
  llave antes de pedir `inv-sync:`, y la 217 escribe esas filas con `inv-sync:` tomado. Postgres lo corta con 40P01 y la
  persona reintenta (no deja nada a medias). Cerrarlo exige tocar el resolver o la 217: **DECISIÓN DEL DUEÑO** (§9).
- **No toca:** la 217, `inv_linea_resolver`, `inv_compras_sincronizar`, la guarda ×3, tablas, políticas, datos, Caja,
  `cash_movements` (caso 96), P&L, Edge, sagrados (`tipCalculations` `7603ba5a` · `cashUtils` `b597c697` · `cierrePozo` `bf22ee44`).
- **Cliente (mismo PR, sin migración):** el Inicio pide los cambios de proveedores **más viejos primero** y «Visto» marca
  hasta el más nuevo mostrado que sea anterior al primero que quedó afuera (Grok 325, parte de pantalla); «Asociar igual»
  reintenta una vez un error pasajero y, si no queda, lo dice sin frenar (Grok 326).

## 2. Huellas (cabeza del PR al firmar)
- `supabase/migrations/228_inv_menores_224_aviso_asociar.sql` md5 `0e33fb93a5b25b724fb892ff8489edb1` · `scripts/sql/228_rollback.sql` md5 `e327c97bd26ec99771491f8ca6341d86`.
- Guarda (md5 del cuerpo vivo sin espacios, = archivo de su migración cargado en Postgres 16; staging lo confirma al correr la
  batería): reasignar `c7451ede…` · deshacer `704350930f07…` · trigger `…e524bd312f127ffb5eedd6c3` · `aviso_marcar_visto` `2fee47ce…` ·
  `inv_asociar_igual_registrar` `fad36d32…` · `inv_linea_resolver` `1f473047…` · `_fe_emisor_gasto_pase_revertir` `b3f32d96…` ·
  `fe_emisor_gasto_pasar_anterior` `129a51df…`.
- Después de la 228: reasignar `35ffa74a…` · deshacer `651f984b…` · trigger `54d9260a…` · aviso `52ef4c1a…` · asociar `149de33b…`.

## 3. Lecturas previas en PROD (solo lectura; las hace la coordinadora antes de pedir la firma)
```sql
begin read only;
select jsonb_build_object(
  'ledger', (select max(version) from supabase_migrations.schema_migrations),
  'md5', (select jsonb_object_agg(proname, md5(regexp_replace(prosrc, '\s', '', 'g'))) from pg_proc
          where proname in ('inv_producto_reasignar', 'inv_producto_reasignacion_deshacer', '_inv_regla_a_activo', 'aviso_marcar_visto',
                            'inv_asociar_igual_registrar', 'inv_linea_resolver', '_fe_emisor_gasto_pase_revertir', 'fe_emisor_gasto_pasar_anterior')),
  'reglas_vigentes_a_inactivos', (select count(*) from public.inv_linea_producto r join public.inv_productos p on p.id = r.producto_id
                                  where r.vigente and not p.activo),
  'visto_en_el_futuro', (select count(*) from public.aviso_visto where visto_hasta > now()),
  'asociar_igual_repetidas', (select count(*) from (select 1 from public.inv_producto_contenido_bitacora where tipo = 'asociar_igual'
                               group by fe_linea, producto_id, aviso having count(*) > 1) x),
  'asociar_igual_sin_regla', (select count(*) from public.inv_producto_contenido_bitacora b
                               join public.fe_comprobantes_pl c on c.id = b.fe_comprobante_id
                               join public.fe_lineas l on l.comprobante_id = c.id and l.numero_linea = b.fe_numero_linea
                              where b.tipo = 'asociar_igual' and not exists (select 1 from public.inv_linea_producto r
                                where r.vigente and r.location_id = b.location_id and r.proveedor = c.emisor_cedula and r.producto_id = b.producto_id
                                  and r.llave = public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)))))::text;
rollback;
```
**Leído en PROD (5-dic, coordinadora, solo lectura):** los 8 md5 de «antes» coinciden con §2, y D-228-2 dio
`reglas_vigentes_a_inactivos` 0 · `visto_en_el_futuro` 0 · `asociar_igual_repetidas` 0 (sin datos viejos que corregir).
Esperado al repetirla antes del merge: lo mismo (si algún md5 es otro, la guarda frena: parar y avisar). Los conteos son datos de hoy: la 228 **no
los corrige** (no toca datos); si `reglas_vigentes_a_inactivos` o `visto_en_el_futuro` dan > 0, se anotan y se decide aparte.

## 4. Pruebas (local, Postgres 16, base `HASTA=224` + preludios 207/211; ROLLBACK)
- `python3 scripts/sql/228_pruebas.py --psql "dbname=<base>" --local` → **38/38** (ronda 2: 2b/2c, 4h, 5i–5m).
- `--mutar todas` → **19/19 muerden** (cada una tira sus casos; 91/93/94 caen además en las que cambian cuerpos: la vuelta
  atrás compara md5 de la 228 sin mutar).

  | Mutación | Caen |
  |---|---|
  | `sin_freno_inactivo` | 1a, 1b, 1c (el deshacer de la 217 deja la regla vigente en X inactivo) |
  | `freno_todo_inactivo` / `freno_todo_sin_reglas` | 1d / 1e |
  | `trigger_sin_sync` | 2a |
  | `vista_sin_rol` (224-3) | 3a (el manager ve la vista previa) |
  | `visto_sin_acotar` / `visto_no_baja_futuro` | 4a–4d / 4d |
  | `igual_sin_asociacion` / `igual_sin_idempotencia` | 5c, 5d / 5b |
  | `igual_sin_vigente` / `_sin_proveedor` / `_sin_local_regla` / `_sin_puede_local` / `_sin_candado` (ronda 2) | 5i / 5j / 5k / 5l / 5m (sin candado, dos toques a la vez dejan 2 filas) |
  | `visto_null_pasa` (ronda 2) | 4h |
  | `deshacer_orden_viejo` / `reasignar_orden_viejo` (ronda 2; orden en el cuerpo vivo) | 2b / 2c |
  | `sin_guarda_md5` / `sin_guarda_sync` | 90, 93 / 94 |
- `python3 scripts/sql/228_carrera.py <base>` (tres sesiones, solo local; se corre junto con la batería) → **7/7** (ronda 3:
  **S7** dos «Asociar igual» a la vez → 1 fila, `registrado` + `ya_estaba`; `igual_candado_tarde` → 2 filas, cae S7): S1–S4 de la 224 con la 228 (mismo
  resultado) · **S5** pase de la 217 + reasignar del artículo que el pase deja inactivo: sin deadlock, reasignar frena (224-1)
  · **S6** pase de la 217 + deshacer: sin deadlock, el deshacer frena (fail closed). `--mutar todas` → **4/4** (con `igual_candado_tarde`):
  `reasignar_orden_viejo` → S5 (y S3) con `deadlock detected` · `deshacer_orden_viejo` → S6 · `trigger_sin_sync` → S4.
- **P2** (`--medir --local`, semilla ×3 de prod de la 224: 3600 FE, 16 140 líneas, 631 reglas; 5 rondas por corrida): 6
  corridas; la primera en frío, reasignar ×2,68 de `resolver_regla` (igual que con la 224: «en local la primera en frío dio
  ×2,6»); las otras cinco, reasignar ×0,94–×1,09 y deshacer ×0,89–×1,06; vista 10–29 ms. La 224 sin la 228 sobre la misma
  base: reasignar ×1,01–×1,08.
- Cliente: `cambiosProveedores` (API y utils), `invCompras.asociarIgual`, `InvPorFactura.render` (aviso «No se pudo anotar…»).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta de §3)
- **Antes:** §3. **Después:** ledger con **una fila 228** `inv_menores_224_aviso_asociar`; los 5 md5 de «después» de §2;
  `inv_linea_resolver`, `_fe_emisor_gasto_*` iguales; los cuatro conteos **iguales** que antes (la 228 no toca datos).
- Check «Supabase Preview» en success. La app: Inicio del owner carga «Cambios en proveedores» (o nada, si no hay);
  «Líneas y costos» → «Productos» → abrir un artículo carga igual.

## 6. Criterios de parada
La guarda frena (md5 o `inv-sync:`) · el ledger no queda con una fila 228 · algún md5 de «después» distinto · un conteo de §3
cambia sin una factura o un «Visto» real entre las dos lecturas. En cualquiera: no se improvisa, se avisa.

## 7. Vuelta atrás
`scripts/sql/228_rollback.sql` (una transacción; guarda: los 5 cuerpos tienen que ser los de la 228) devuelve los 5 cuerpos
anteriores **tal cual** (copiados de la 224, 220 y 222; probado: md5 idénticos, caso 91). No toca datos: las filas de
«Asociar igual» y los «visto hasta» que dejó la 228 valen para la versión anterior. Con el `.sql` en el ledger de prod, el
archivo NO se borra (regla 10): se corrige con migración nueva.

## 8. Prompt para la sesión de CC del dueño (staging; Management API, ref fijo)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/menores-224-325-326, cabeza <SHA del PR>.
Objetivo: batería (38 casos), 19 mutaciones y P2 de la mig 228 en STAGING, sin dejar nada: cada corrida es UN bloque que
termina en un ERROR a propósito con el resultado en JSON (raise exception '228-RESULTADO {…}'; nunca llega a commit). El
bloque pesa ~76 KB (tope 100 KB: el .py frena si pasa). De a UNA llamada por vez.
0. Leé el ref en pantalla. Solo lectura:
   select max(version) from supabase_migrations.schema_migrations;   → 224 o más
   select jsonb_object_agg(proname, md5(regexp_replace(prosrc,'\s','','g'))) from pg_proc
    where proname in ('inv_producto_reasignar','inv_producto_reasignacion_deshacer','_inv_regla_a_activo','aviso_marcar_visto',
                      'inv_asociar_igual_registrar','inv_linea_resolver','_fe_emisor_gasto_pase_revertir','fe_emisor_gasto_pasar_anterior');
     → los 8 md5 de PASE-228 §2 (si alguno es otro: pará y traelo)
1. En el clon de la rama, con SUPABASE_ACCESS_TOKEN de la sesión (no lo muestres):
   python3 scripts/sql/228_pruebas.py --staging                 → {"ok": 38, "total": 38, "fallan": [], …}
   python3 scripts/sql/228_pruebas.py --staging --mutar todas   → 19 líneas «✓», ninguna «✗»
   python3 scripts/sql/228_pruebas.py --staging-medir           → 3 líneas «✓» (vista < 500 ms; reasignar y deshacer < 8 s y
                                                                  ≤ ×2 de resolver_regla); md5_224 = 35ffa74a… · 651f984b… · 54d9260a…
   (Para verlo a mano: --armar-staging imprime el bloque; --mutar X, el de una mutación.)
   md5 del .sql en el clon: 0e33fb93a5b25b724fb892ff8489edb1
   Si reasignar da > ×2, corré --staging-medir UNA vez más y traé las dos salidas (en local la primera en frío dio ×2,68).
   228_carrera.py es solo local: no la corras en staging. Va JUNTO con la batería (la corre el agente o la coordinadora en un
   Postgres 16 local, `HASTA=224`): `python3 scripts/sql/228_carrera.py <base>` → 7 «✓» y `--mutar todas` → 4 «✓». La batería
   sola no prueba la carrera de «Asociar igual» (S7) ni el orden de candados entre sesiones (S5/S6).
2. Repetí el 0 (mismos md5: la 228 no quedó) y:
   select count(*) from auth.users where id::text like '00000000-0000-4000-8228-%';  → 0
Guardrails: no apliques la 228 en staging ni toques prod. Si algo pide confirmar un drop/delete/truncate, NO reescribas el SQL
para esquivarlo (regla 14): pará y avisá. Si sale «✗» o fallan casos, no reintentes: traé la salida tal cual.
Entrega: las tres salidas, hora CR y SHA.
```

**Límite conocido (325, «Visto»):** el cliente compara con la precisión de la base (µs, `instanteUs`) y ordena por (`en`, `id`)
igual que la consulta. «Visto hasta» guarda solo el instante, no el `id`: si más de 50 cambios caen en el MISMO microsegundo que
el primero que queda afuera, «Visto» marca solo los anteriores a ese instante (los del empate vuelven a salir; nunca se
esconden). Si los 50 mostrados tienen ese mismo instante, «Visto» no marca nada. Guardar también el `id` sería otra columna en
`aviso_visto` (no vale el costo: la bitácora escribe un cambio por transacción).
**Preexistente (backlog #54):** activar y desactivar el mismo artículo (208 mueve `actualizado_en`) y después deshacer el pase
de la 217 deja una regla vigente en un inactivo. No lo abre la 228.

## 9. Decisiones abiertas
- **D-228-1 · límite 208 ↔ 217 (pre-existente):** (a) dejarlo (40P01 raro, se reintenta; **recomendada**) · (b) migración
  aparte que toque `inv_linea_resolver` para pedir `inv-sync:` antes de dar de baja la regla vieja · (c) tocar la 217.
- **D-228-2 · datos viejos:** cerrada: en prod dio 0/0/0 (§3), no hay nada que limpiar.

## 10. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| 2026-12-05 | Agente constructor | PR #462 en borrador; local: batería 30/30, mutaciones 11/11, carrera 6/6 y 3/3, P2. Staging: pendiente (§8) |
| 2026-12-05 | Coordinadora | Lecturas de §3 en prod: 8 md5 coinciden · D-228-2 0/0/0 |
| 2026-12-05 | Agente constructor | Ronda 2 (verificador: CAMBIOS): null en «Visto», 8 casos y 8 mutaciones nuevas, µs en el cliente. Batería 38/38, mutaciones 19/19. Cuerpo de `inv_producto_reasignar` sin cambios (`35ffa74a…`, base del #461) |
