# Pase a PROD de la mig 244 (Conteo físico C1: esquema y funciones) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema, permisos y un cambio de datos (nueve tablas nuevas, 31 funciones nuevas —cuatro
ejecutables por `anon` para el aparato sin sesión—, columna nueva `employees.location_id` y su carga). No se mergea ni
se aplica sin su firma por chat sobre el SHA de cabeza del PR.

**Ronda 2 (10-dic, verificador independiente + decisiones del dueño):** locales estrictos (`mis_locales_estricto`,
sin local = ninguno, D-G28-3) · el envío acepta solo productos activos de ese lugar · empleados por local (columna +
carga de santa-teresa a los activos sin local, guarda de conteo exacto) · la revisión y la aprobación muestran quién
habilitó el aparato (I16 desde el aparato, aceptado por el dueño) · tope de activación y vencimiento de la credencial.
La banda y «la vez pasada» quedan como estaban (aceptado por D-RI-2).

Formato de `PASE-243`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/conteo-c1-esquema` sobre `main` `ca39561`. Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde, verificador independiente de esquema
y permisos). Validación física: **no aplica en este PR** (no hay pantalla; la validación física llega con C2 y C3).

Spec: `claude/SPEC-recetas-inventario-2026-12-10.md` §3, §4.2, §7.1 fila C1, §10 (decididas y precisiones del dueño del
10-dic) y contrato C-7 de la spec del 5-dic.

## 1. Qué pasa y qué no

**Pasa (todo nuevo, nada reemplazado):**
- Tablas: `inv_conteo_areas` (área habilitada por local + fecha de arranque) · `inv_jefes_area` (casilla «Jefe de Barra» /
  «Jefe de Cocina», solo inserción con vigente) · `inv_lugares` · `inv_producto_lugar` (orden de la estantería) ·
  `inv_dispositivos` y `inv_dispositivo_codigos` (solo huellas sha256) · `inv_conteo_envios` · `inv_conteo_lineas`.
  RLS prendida en las ocho; lectura directa solo owner/contador y manager de su local (como la 208); las dos de aparatos
  sin grant para nadie; `anon` sin ningún permiso de tabla.
- Funciones (todas `SECURITY DEFINER` salvo dos cálculos puros, `search_path = public, pg_temp`, rol y local adentro):
  - configurar: `inv_jefe_area_marcar` (solo owner) · `inv_conteo_area_configurar` (owner, manager del local) ·
    `inv_lugar_guardar`, `inv_lugar_baja`, `inv_lugar_productos` (jefe de ESA área del local, owner, manager del local) ·
    `inv_lugares` (lectura de la configuración; también contador);
  - aparatos: `inv_aparato_codigo`, `inv_aparatos`, `inv_aparato_revocar` (owner, manager del local);
  - aparato sin sesión (`anon`): `inv_aparato_activar` (canjea el código de un solo uso, 10 min) · `inv_aparato_catalogo`
    (nombre, unidad, orden, banda; **ni stock, ni costo, ni proveedor**) · `inv_aparato_vez_pasada` (la cantidad
    anterior solo si el valor cae fuera de la banda ⅓–×3) · `inv_aparato_enviar`. Sin credencial válida: 42501;
  - con sesión: `inv_conteo_catalogo`, `inv_conteo_enviar` (todo rol activo menos proveedor, en sus locales);
  - `inv_conteo_aprobar` (owner o manager del local que **no** contó: ni su sesión ni su nombre; I16);
  - `inv_stock(local, área, fecha)` (owner, contador, manager del local): último conteo completo aprobado + compras/NC
    vigentes posteriores, al cierre del día; conteo a la APERTURA (D-G22-2); negativo marcado, no bloquea (D-A6).

- Locales estrictos: `mis_locales_estricto()` y `puede_ver_local_estricto(local)` (`SECURITY DEFINER`, EXECUTE solo
  `authenticated`). Todas las funciones y políticas de la 244 los usan. `mis_locales`/`puede_ver_local` (091) no cambian.
- `employees.location_id` (nueva, nullable, FK a `locations`). Local de un empleado = esa columna; si está vacía, los de
  su perfil. **Carga:** `santa-teresa` a los empleados activos sin columna ni local de perfil. **Guarda de conteo
  exacto: 8** (prod, 10-dic, solo lectura: 12 activos, 8 sin local, los 8 sin perfil). Si el día del merge no da 8, la
  migración se para sin tocar nada: re-medir, cambiar el número y re-firmar.
- `inv_aparato_intentos` (registro del tope; nadie la lee) e `inv_conteo_revision(local, área, fecha)` (gerencia).

**No pasa:** no toca `inv_productos`, `inv_movimientos` (solo los lee), `profiles`, ninguna función ni política
existente. De `employees`, solo la columna nueva y su carga. I5: no escribe `cash_movements`. Sin sagrados, sin Edge.
Nadie ve nada nuevo en la app.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/244_inv_conteo_esquema.sql`: el de la cabeza (`git hash-object`, 12 caracteres; anotar al firmar).
- La guarda de la 244 no compara cuerpos (no reemplaza nada): exige que existan `get_my_role`/`puede_ver_local`/
  `mis_locales` (091) y las columnas leídas de `inv_productos`, `inv_movimientos`, `employees`; que no existan sus
  funciones, y que sus tablas no existan o tengan la misma forma (las que dejó una vuelta atrás con datos).
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Prerrequisitos

- Ledger de prod en **243** (10-dic, leído en solo lectura). La 244 no depende de 238–243.
- **Justo antes del merge** (prod, solo lectura) tiene que dar **8**; si no, se para (§6):

```sql
begin read only;
select count(*) from public.employees e
 where e.is_active and not exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id);
rollback;
```
- Ninguno de datos: el conteo arranca vacío. Habilitar áreas, marcar jefes y habilitar aparatos es trabajo de C2/C3 (con
  pantalla) o del owner por SQL firmado aparte; no de este pase.

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, ledger 237, sin aplicar 238–243 porque la 244 no las usa; UNA llamada al
  conector con las fuentes como literales —sin salidas a internet—, una transacción que termina en ROLLBACK, datos
  ficticios; la guarda de conteo se fija con el conteo de staging): batería con migración y vuelta atrás → **38/38**
  (10-dic 11:11 CR). Después: staging intacto (sin tablas, funciones ni columna de la 244, ledger 237).
- **Mutaciones (R41):** 20, en la misma llamada de staging y en local (Postgres 16, base hasta 243): las 20 muerden,
  cada una con sus casos. Detalle en el PR.
- **P2:** prod (solo lectura, 10-dic): la consulta de flujos de `inv_stock` con los 347 productos activos y los 5 597
  movimientos de Santa Teresa, ancla 2-nov → **183 ms**. Staging con ~3× prod sembrado en la transacción (1 042
  productos, 16 802 movimientos, dos anclas con todas las líneas): `inv_stock` barra 25 ms · cocina 28 ms · catálogo
  42 ms (ronda 2: 20 · 26 · 37 ms); peor caso sin estadísticas al día (justo después de la siembra): cocina 1 005 ms.
  Meta < 2 s.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                  -- antes 243 · después 244
       (select count(*) from supabase_migrations.schema_migrations where version = '244') as fila,   -- antes 0 · después 1 (con su name)
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
          and relname in ('inv_conteo_areas', 'inv_jefes_area', 'inv_lugares', 'inv_producto_lugar', 'inv_dispositivos',
                          'inv_dispositivo_codigos', 'inv_conteo_envios', 'inv_conteo_lineas', 'inv_aparato_intentos')
          and relrowsecurity) as tablas_rls,                                                       -- antes 0 · después 9
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
          and (proname ~ '^_?inv_(conteo|lugar|aparato|jefe|stock|banda|anclas|puede_c|hoy_cr)' or proname in ('inv_lugares', 'inv_aparatos')))
          as funciones,                                                                             -- antes 0 · después 29
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
          and proname in ('mis_locales_estricto', 'puede_ver_local_estricto')) as estrictas,          -- antes 0 · después 2
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'employees'
          and column_name = 'location_id') as col_local,                                            -- antes 0 · después 1
       (select count(*) from public.employees e where e.is_active and e.location_id is null
          and not exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id)) as sin_local,
                                                                                                    -- antes 8 (sin columna: contar sin «location_id is null») · después 0
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'inv\_%'
          and has_function_privilege('anon', oid, 'execute')) as anon_inv,                          -- antes 0 · después 4 (las del aparato)
       (select count(*) from information_schema.role_table_grants where grantee = 'anon'
          and table_name in ('inv_conteo_areas', 'inv_jefes_area', 'inv_lugares', 'inv_producto_lugar', 'inv_dispositivos',
                             'inv_dispositivo_codigos', 'inv_conteo_envios', 'inv_conteo_lineas')) as anon_tablas, -- 0 y 0
       (select count(*) from public.inv_movimientos) as movimientos,                                -- antes = después
       (select count(*) from public.cash_movements) as caja;                                        -- antes = después
rollback;
```

Después, funcional (prod, solo lectura): `select public.inv_aparato_catalogo(repeat('f', 64), 'barra')` como `anon` →
error 42501 «este aparato no está habilitado». Nada más: sin áreas habilitadas no hay qué contar.

## 6. Criterios de parada

- La guarda frena: no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 244 con su `name`.
- §3 no da 8 justo antes del merge (la guarda frenaría el Branching): no se mergea; re-medir y re-firmar.
- `tablas_rls` ≠ 9, `funciones` ≠ 29, `estrictas` ≠ 2, `col_local` ≠ 1, `sin_local` ≠ 0, `anon_inv` ≠ 4,
  `anon_tablas` ≠ 0, o cambian `movimientos` o `caja`.

## 7. Vuelta atrás

`scripts/sql/244_rollback.sql` (una transacción): saca las políticas de lectura, borra las 31 funciones y
`inv_aparato_intentos`; borra las otras ocho tablas **solo si están todas vacías**; si ya hay lugares, jefes, aparatos
o conteos de personas, las conserva (sin funciones ni políticas: nadie las lee) y lo avisa. `employees.location_id`
**se queda** (asignación de cada empleado a su local, decisión del dueño). No toca nada que la 244 no creó. Regla 10: si la 244 ya está en el ledger de prod, su `.sql` no se
borra de `main`: la vuelta atrás va como migración nueva con este contenido.

## 8. Orden

1. Firma del dueño sobre el SHA (y verificador independiente sobre ese SHA: esquema, permisos, aparato sin sesión).
2. Ventana D1 (regla 3). Traer `main` si hace falta (regla 15: re-firma si cambia el SHA).
3. Merge → Branching aplica la 244 → humo §5 → bitácora acá y ⚡ARRANQUE. Alinear staging cuando haga falta.

## 9. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué | SHA |
|---|---|---|---|
| | | | |
