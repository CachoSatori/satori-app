# Pase a PROD de la mig 222 `inv_contenido_por_unidad` (contenido por unidad, pieza 3) — SIN FIRMA

Formato de `PASE-218`. Vía: **merge → Branching** (nada a mano en prod; sin Edge, sin secretos, sin cron; nada bajo
`supabase/functions/`). Origen: [SPEC-contenido-por-unidad](../specs/SPEC-contenido-por-unidad.md) §5 (pieza 3), diseño
firmado 3-dic (D1–D8) y decisiones del dueño del 3-dic (tarde): **D6-bis** (con el ajuste del 3-dic: el manager usa «Otro…» y
deshace lo suyo), **D9** (mezcla: nada) y **D10** («Asociar igual»: una fila). Rama `claude/mig219-contenido`.
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA de cabeza del PR, Gate
verde, batería + mutaciones + P2 en staging por la sesión de CC del dueño —regla 14, §8—, verificador independiente —esquema,
plata y permisos—).

**Numeración:** la spec la reservó como **219**, pero la **220 entró a prod antes** (ledger 220, leído el 3-dic). Branching
rechaza una versión menor que la última aplicada y `migraciones.test.ts` (R16) también: va como **222** (la 221 ya está en prod).
La 219 queda registrada como «no se usa» (regla 4 de numeración: un número no se reutiliza).

## 1. Qué pasa y qué no

**Pasa:**
- `inv_productos`: 5 columnas nuevas (`unidad_base` g·ml·ud · `contenido_base` > 0 y ≤ 1 000 000 · `contenido_origen` ·
  `contenido_por` · `contenido_en`) y 7 restricciones (los dos o ninguno; «no va en recetas» sin base; medida ⇔ origen
  `medida` con la base fija; `ud`+`ud` ⇒ 1; base `ud` ⇒ entero; listas cerradas; rango).
- **Relleno solo de los artículos de medida** (activos e inactivos): g → g 1 · litro → ml 1 000 · galón → ml 3 785, origen
  `medida`. **Ningún artículo de conteo se toca** (lo frena el chequeo final de la propia migración).
- `inv_producto_contenido_bitacora`: solo inserta (trigger `BITACORA_INMUTABLE` para update, delete y truncate); RLS de lectura
  como `inv_productos`; sin grant de escritura. Tipos `contenido` (antes → después) y `asociar_igual` (línea de FE + aviso; la
  línea como `fe:<clave>:<n.º>` —lo que manda la pieza 2, #450— y resuelta a comprobante + número con FK a `fe_lineas`).
- Funciones nuevas: `_inv_base_de_unidad` (tabla única, gemela de `conversiones.ts`, contrato en `contenidoBase222.test.ts`) ·
  `_inv_costo_base` (referencia ÷ contenido; null si falta o ≤ 0, **nunca 0**; ni `authenticated` la ejecuta) ·
  `inv_producto_contenido` · `inv_contenido_pendientes` · `inv_asociar_igual_registrar` · `inv_producto_crear` de 9 argumentos.
- `inv_costos`: el cuerpo de la 208 **tal cual** + 3 claves por artículo (`unidad_base`, `contenido_base`, `costo_base`) en dos
  líneas marcadas «-- 222». La de 6 argumentos de `inv_producto_crear` se conserva (la usa la app) y delega con contenido nulo.

**Permisos (D6-bis):**

| Quién | Completar un vacío | Corregir uno ya cargado | «No va en recetas» | Deshacer | Asociar igual | Ver |
|---|---|---|---|---|---|---|
| owner · contador | todo origen | sí | sí | sí (es corregir) | sí | todo |
| manager, su local | factura · nombre · «Otro…» (manual) | no | no | solo lo que **él** cargó desde vacío, si sigue igual | sí | su local |
| manager, otro local · cajero · resto | no | no | no | no | no | nada |

**No pasa:** `inv_movimientos`, `inv_linea_producto`, `inv_linea_resolver`, `inv_compras_sincronizar`, la guarda ×3
(`_inv_costo_referencia`), `inv_cola`, `inv_foto_confirmar`, `inv_avisos_precio`, `fe_*`, Caja, pagos, P&L, Edge y sagrados.
Ningún artículo cambia de unidad; el stock y el costo de referencia dan exactamente lo mismo. Mezcla de presentaciones (D9):
nada. **Lo que ve el personal: nada todavía** (la pantalla es la pieza 4; la app de hoy ignora las claves nuevas).

## 2. Huellas (SHA de la rama: la cabeza del PR al firmar)
- `sha256` `supabase/migrations/222_inv_contenido_por_unidad.sql` = `1655b647942db9fb77453fd6950e19176008a446f0bc0144d3fd0d8580c86299`
- `sha256` `scripts/sql/222_rollback.sql` = `f8a75960b96a16d97569f64cab7daba1622dcd1282cf5b1ac37832d6c8ebe2ca`
- md5 sin espacios (guarda R13): `inv_costos` 208 `ae342eb1…` → 222 `da7d8e49…` · `inv_producto_crear(6)` 208 `e5a39a02…` →
  222 `7ccee39e…` · `inv_producto_crear(9)` `1dba23b0…`. Sin las líneas «-- 222», el cuerpo de `inv_costos` da `ae342eb1…`.
- Sagrados sin cambios: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Lecturas previas en PROD (3-dic ~16:00 CR; ref `yiczgdti…` = `satori-app` leído antes; `begin read only … rollback`; solo conteos)

| Qué | Valor |
|---|---|
| Ledger | **220** a las ~16:00; **221** re-leído a las ~16:25 (`221`, `220`, `218`) |
| md5 `inv_costos` / `inv_producto_crear(6)` | `ae342eb1…` / `e5a39a02…` (= repo, = staging, = local) |
| `_fe_rol_compras` / `_fe_puede_local` / `_inv_costo_referencia` | `88a1994e…` / `10153659…` / `8c9edb0d…` (= staging) |
| Artículos | 407 (269 activos) · **108 de medida** (79 g, 19 litro, 10 galón; **107 activos**) · **299 de conteo** (162 activos) · 0 con unidad fuera de la lista · 1 local |
| Movimientos | 4 789 (4 355 vigentes) |
| Columnas / bitácora / funciones de la 222 | no existen |
| `inv_productos`: políticas / grants a authenticated / triggers | `inv_productos_leer` (select) / SELECT / ninguno |
| Métrica de altitud (BASE-PROFUNDIDAD, «costo por unidad base») | **58,7 %** del monto de 30 días en categorías de receta |

Staging (`hwiatgic…` = `satori-staging`, leído en solo lectura): ledger **218** (no tiene la 220; **la 222 no la necesita**),
mismos md5; 2 artículos y 2 movimientos (staging **no tiene datos de prod**: ver §4).

## 4. Pruebas
- **Batería** `scripts/sql/222_pruebas.py --local` (Postgres 16, base `HASTA=221`, ROLLBACK): **97/97**. Cubre: contrato de
  `inv_costos` (md5 por fila y orden, 6 combinaciones de rol y local, antes = después menos las 3 claves) y el cuerpo textual
  = 208 · relleno (medida activos e inactivos; 0 de conteo) · cada restricción · `inv_producto_contenido` por rol con JWT
  (owner, contador, manager de su local, otro manager del mismo local, manager de otro local, cajero, anon, y quien corrigió
  siendo owner y ahora es manager) · las dos firmas de `inv_producto_crear` (la de 6 resuelve sola con argumentos con nombre,
  como PostgREST; respuesta y errores de la 208 iguales) · bitácora (inmutable, RLS) · «Asociar igual» (exactamente una fila;
  reglas y movimientos idénticos) · `inv_contenido_pendientes` (filtro, 90 días, regla vigente, orden de §4.3, permisos) ·
  grants · cuerpos que no se tocan (12 funciones) · guarda (segunda corrida, md5 ×2, unidad fuera de lista), vuelta atrás
  (sin exportar frena, cuerpos cambiados frena, «no está» frena, deja la 208) y reaplicar.
- **Mutaciones: 59/59 muerden** (`--lista`; restricciones, relleno, D6-bis caso por caso, costo por unidad base, contrato,
  pendientes, asociar igual, bitácora, crear, guardas, vuelta atrás).
- **P2** (`--medir`, semilla ×3: 1 221 artículos, 16 200 líneas y movimientos, 900 reglas; local PG16, 2 núcleos):
  `inv_costos` **pareado** (cuerpo 208 contra 222 sobre los mismos datos, 30 pares alternados) mediana **×1,03–×1,05** (meta
  ≤ ×1,10) · rondas antes/después de aplicar (incluye el ancho nuevo de la tabla; ruido de la máquina ×0,89–×1,21 entre
  corridas) mediana ×0,99–×1,10 · contrato md5 de todas las filas igual en las 4 rondas · `inv_contenido_pendientes` **~55–60 ms**
  con 747 artículos pendientes (meta ≤ 500 ms) · `inv_producto_contenido` ~1–4 ms.
- **Contrato con datos de prod:** staging no tiene datos de prod (2 artículos), así que el «md5 por fila con datos de prod» se
  hace **en el humo del pase** (§5): md5 de `inv_costos` sin las 3 claves, en prod, justo antes y justo después del merge.
- **Staging (regla 14): pendiente**, la corre la sesión de CC del dueño con el prompt de §8 (conector, sin psql).

## 5. Humo antes y después (prod, solo lectura; la MISMA consulta antes y después, en una ventana sin FE nuevas)
```sql
begin read only;
select set_config('request.jwt.claims', json_build_object('sub', (select id from public.profiles where role = 'owner' and is_active
       order by id limit 1), 'role', 'authenticated')::text, true);
select jsonb_build_object(
  'ledger', (select max(version) from supabase_migrations.schema_migrations),
  'md5_costos', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_costos(text)'::regprocedure),
  'md5_crear6', (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = 'public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure),
  'articulos', (select count(*) from public.inv_productos),
  'movimientos', (select count(*) from public.inv_movimientos), 'mov_ultimo', (select max(creado_en) from public.inv_movimientos)::text,
  'costos_n', (select jsonb_array_length(public.inv_costos(null) -> 'productos')),
  'costos_md5', (select md5(string_agg((e - 'unidad_base' - 'contenido_base' - 'costo_base')::text, '|' order by o))
                   from jsonb_array_elements(public.inv_costos(null) -> 'productos') with ordinality y(e, o)))::text;
rollback;
```
- **Antes** (anotar): ledger 221 (o el último), md5 `ae342eb1…` / `e5a39a02…`, y `costos_md5`, `costos_n`, `movimientos`, `mov_ultimo`.
- **Después:** ledger con **una fila 222** `inv_contenido_por_unidad` · md5 `da7d8e49…` / `7ccee39e…` · **`costos_md5` y `costos_n`
  iguales a los de antes** (si `movimientos` o `mov_ultimo` cambiaron entre las dos lecturas, repetir el antes sobre una copia
  no se puede: se compara con el `costos_md5` de una segunda lectura «después» inmediata y se anota) · y además:
```sql
begin read only;
select jsonb_build_object(
  'medida_con_base', (select count(*) from public.inv_productos where contenido_origen = 'medida'),           -- 108
  'conteo_tocados', (select count(*) from public.inv_productos where unidad not in ('g', 'litro', 'galon')
                       and (unidad_base is not null or contenido_base is not null or contenido_origen is not null
                            or contenido_por is not null or contenido_en is not null)),                       -- 0
  'bitacora', (select count(*) from public.inv_producto_contenido_bitacora),                                 -- 0
  'anon_ejecuta', (select count(*) from pg_proc where proname in ('inv_producto_contenido', 'inv_contenido_pendientes',
                   'inv_asociar_igual_registrar', 'inv_producto_crear') and has_function_privilege('anon', oid, 'EXECUTE')),   -- 0
  'politicas_bitacora', (select count(*) from pg_policies where tablename = 'inv_producto_contenido_bitacora'))::text;  -- 1
rollback;
```
- Check «Supabase Preview» en success («All migrations are up to date»). La app: Inventario → «Artículos y costos» carga igual.

## 6. Criterios de parada
Cualquier diferencia en §5 · Branching falla · la migración aborta por una guarda (no tocó nada: se investiga, no se fuerza) ·
«Artículos y costos» no carga.

## 7. Vuelta atrás
`scripts/sql/222_rollback.sql` (una transacción: repone los cuerpos de la 208, borra funciones, bitácora y columnas, y la fila
222 del ledger) **y en el mismo momento** un PR que saca el `.sql` de `main` (regla 10 / skill §6). No hay nada que devolver en
stock ni costos. **Antes**, si ya hay contenidos cargados por personas o filas en la bitácora, exportarlos (son decisiones del
dueño, del contador o del manager) y recién ahí marcar la sesión; si no, la vuelta atrás se para sola:
```sql
begin read only;
select jsonb_build_object('productos', (select jsonb_agg(jsonb_build_object('id', id, 'base', unidad_base, 'contenido', contenido_base,
         'origen', contenido_origen, 'por', contenido_por, 'en', contenido_en)) from public.inv_productos
         where contenido_origen is not null and contenido_origen <> 'medida'),
       'bitacora', (select jsonb_agg(b order by b.id) from public.inv_producto_contenido_bitacora b))::text;
rollback;
-- guardar el resultado fuera del repo; después, en la sesión de la vuelta atrás:
-- set satori.rollback_222_exportado = 'si';  y correr scripts/sql/222_rollback.sql
```

## 8. Prompt para la sesión de CC del dueño (staging, SIN psql)
```
TURNO DE STAGING (ref hwiatgicyyqyezqwldia = satori-staging; NO prod). Rama claude/mig219-contenido, cabeza <SHA del PR>.
Objetivo: batería (97 casos), 59 mutaciones y P2 de la mig 222 en staging por el conector de Supabase (execute_sql), de a UNA
llamada, sin psql y sin dejar nada: cada consulta termina en un ERROR a propósito con el resultado en JSON (deshace todo).
0. get_project hwiatgicyyqyezqwldia → name «satori-staging». Una llamada execute_sql:
   select max(version) from supabase_migrations.schema_migrations;   → 218 o más (la 222 no necesita la 220)
   y otra: select to_regclass('public.inv_producto_contenido_bitacora');   → null
1. En el clon de la rama: python3 scripts/sql/222_pruebas.py --conector > /tmp/222_bateria.sql   (~129 KB)
   UNA llamada execute_sql (project_id hwiatgicyyqyezqwldia) con el archivo ENTERO como query.
   Esperado: ERROR cuyo texto es un JSON con "todo_ok": true, "bateria": "97/97", "mutaciones": "59/59 muerden", "no_muerden": {}.
2. python3 scripts/sql/222_pruebas.py --medir > /tmp/222_medir.sql   (~104 KB). UNA llamada execute_sql con el archivo entero.
   Esperado: ERROR con un JSON: "contrato_md5_igual": true · "pareado_mediana_x" ≤ 1.10 · "pendientes_mediana" ≤ 500.
3. Repetí el 0 (to_regclass → null) y: select count(*) from auth.users where id::text like '00000000-0000-4000-8222-%';  → 0
Guardrails: no apliques la 222 en staging ni toques prod. Si el conector pide confirmar por un drop/delete/truncate, NO
reescribas el SQL para esquivarlo (regla 14): pará y avisá. Si el JSON dice todo_ok false, no reintentes: traé el JSON.
No muestres conexiones ni claves.
Entrega: los dos JSON tal cual, hora CR y SHA.
```

## 9. Firma y bitácora
| Fecha y hora (-06:00) | Quién | Qué |
|---|---|---|
| — | — | (sin firma) |
