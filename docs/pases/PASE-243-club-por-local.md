# Pase a PROD de la mig 243 (Club por local) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y permisos (una función nueva, cuatro filtros y seis funciones reemplazados, 17
políticas cambiadas). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR #501.

Formato de `PASE-242`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/club-por-local` sobre `main` `fd2988b`. Responsables: ejecución = sesión
coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde, verificador independiente de esquema
y permisos). Validación física: owner y el cajero (Club → «Escanear» y «Miembros» en su local).

## 1. Qué pasa y qué no

**Pasa:**
- Función nueva `club_mis_locales()` (`SECURITY DEFINER`, `STABLE`, `search_path = public, pg_temp`; EXECUTE solo
  `authenticated` y `service_role`): owner/contador activos → todos los locales; otro rol activo → solo sus filas de
  `profile_locations` (**sin asignación, ninguno**: D-G28-3); inactivo o sin sesión → ninguno.
- `club_puede_ver_local`, `club_exigir_local`, `club_exigir_local_de`, `club_ve_ficha` (170/172/176): de «solo el
  manager» a todo rol salvo owner y contador. ACL sin cambios.
- Seis funciones, mismo cuerpo, `puede_ver_local`/`mis_locales` (091) → `club_puede_ver_local`/`club_mis_locales`:
  `club_caja_miembros`, `club_caja_solicitudes_socio`, `club_alertas_inicio`, `club_tablero_mes`,
  `club_embudo_anfitrion`, `club_locales_de_reporte`.
- Las 17 políticas del Club de la 176: owner/contador todo; el resto solo `club_mis_locales()`.

**No pasa:** ningún dato cambia; `mis_locales()`/`puede_ver_local()` (091) siguen igual (Caja, Ventas, Inventario, Mi
Rendimiento no cambian); ningún núcleo ni envoltorio de la 170/172/176; I5: no escribe `cash_movements` ni ninguna tabla;
sin sagrados ni Edge.

**Qué ve el personal:** ver «Qué ve el encargado / cajero» en el PR #501 y la guía 6.13 (Antes de empezar, Tarea 7b).

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar.
- Blob de `supabase/migrations/243_club_por_local.sql`: el de la cabeza (`git hash-object`, 12 caracteres; anotar al firmar).
- Guarda de la 243 (md5 de `prosrc`, leídos en PROD y staging en solo lectura el 10-dic, ledger 242, iguales):
  `club_puede_ver_local` `0cd98220…` · `club_exigir_local` `d909de29…` · `club_exigir_local_de` `76dfc2b8…` ·
  `club_ve_ficha` `8cb118ec…` · `club_caja_miembros` `05b43c33…` · `club_caja_solicitudes_socio` `aea7908b…` ·
  `club_alertas_inicio` `23037cea…` · `club_tablero_mes` `7c54bfc0…` · `club_embudo_anfitrion` `88ae0bd5…` ·
  `club_locales_de_reporte` `bf26acd2…` (completos en la migración). Políticas: `md5(qual)` de las 17 (y `with_check` de
  `club_contacto_gerencia`), completos en la migración.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44`.

## 3. Prerrequisito: nadie activo sin local (antes del merge)

Con la 243, un usuario activo que no es owner ni contador y no tiene fila en `profile_locations` **deja de ver el Club**.
Medido en prod el 10-dic (solo lectura): **4** activos sin local fuera de owner/contador (cajero 1, salonero 2, barman 1).

- La carga (una fila `santa-teresa` por cada uno en `profile_locations`) es **otro cambio de datos en prod, con firma
  aparte**; la hace la sesión coordinadora (Admin o SQL firmado). **Este pase no la hace**: solo verifica que exista.
- Verificación (prod, solo lectura, sin nombres) — tiene que dar **0** antes del merge:

```sql
begin read only;
select p.role::text as rol, count(*) as sin_local
  from public.profiles p
 where p.is_active and p.role not in ('owner', 'contador')
   and not exists (select 1 from public.profile_locations pl where pl.profile_id = p.id)
 group by 1 order by 1;                                                   -- esperado: ninguna fila
rollback;
```

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, ledger 237, una transacción que aborta siempre, datos ficticios): batería
  `scripts/sql/243_pruebas.sql` completa con migración y vuelta atrás → **27/27** (sobre `54de023`; desde entonces cambian
  solo dos asserts de la batería y un chequeo más en la vuelta atrás, no la migración). Después: staging intacto (sin
  `club_mis_locales`, md5 iguales, ledger 237).
- **Local** (Postgres 16, base hasta 242): `python3 scripts/sql/243_pruebas.py --local "<local>" --semilla-local` → 27/27;
  `--mutar todas` → las 6 mutaciones muerden.
- **P2** (staging, volumen ≈ prod en Santa Teresa: 339 fichas / 2538 movimientos; prod 363 / 2703): cajero por RLS,
  miembros 42 ms, roles 78 ms, saldos 38 ms, movimientos 310 ms; `club_caja_miembros` 18 ms.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                         -- antes 242 · después 243
       (select count(*) from supabase_migrations.schema_migrations where version = '243') as fila_243,       -- antes 0 · después 1 (con su name)
       to_regprocedure('public.club_mis_locales()') is not null as fn_nueva,                                 -- antes false · después true
       (select string_agg(p.proname || '=' || left(md5(p.prosrc), 8), ' ' order by p.proname) from pg_proc p
         where p.oid in (to_regprocedure('public.club_puede_ver_local(text)'), to_regprocedure('public.club_exigir_local(text)'),
                         to_regprocedure('public.club_exigir_local_de(text)'), to_regprocedure('public.club_ve_ficha(text)'),
                         to_regprocedure('public.club_caja_miembros(text)'), to_regprocedure('public.club_caja_solicitudes_socio(text)'),
                         to_regprocedure('public.club_alertas_inicio(text)'), to_regprocedure('public.club_tablero_mes(date,text)'),
                         to_regprocedure('public.club_embudo_anfitrion(date,text,boolean,uuid)'),
                         to_regprocedure('public.club_locales_de_reporte(text)'))) as md5_10,
                                                                    -- antes = §2 · después los 10 cambian (contrato: el del repo en la cabeza)
       (select count(*) from pg_policies where schemaname = 'public' and tablename like 'club%'
          and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'club_mis_locales') as pol_243,          -- antes 0 · después 17
       (select count(*) from pg_policies where schemaname = 'public' and tablename like 'club%'
          and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(^|[^_])mis_locales\(') as pol_091,      -- antes 17 · después 0
       (select count(*) from public.club_miembros) as fichas;                                                -- antes = después
rollback;
```

**`club_mis_locales()` por rol, simulado** (después del merge; prod, solo lectura; un usuario activo de cada rol, por id,
sin mostrar nombres):

```sql
begin read only;
select set_config('request.jwt.claims', json_build_object('sub', :'uid', 'role', 'authenticated')::text, true);
set local role authenticated;
select public.club_mis_locales();          -- owner/contador: todos los locales · cajero/manager/salonero/barman: {santa-teresa}
select count(*) from public.club_miembros; -- cajero: = fichas de santa-teresa · salonero/barman: 0 (sin acceso, como hoy)
rollback;
```

Después, físico: el owner ve el Club igual; el cajero, «Escanear» y «Miembros» de Santa Teresa sin selector (un local).

## 6. Criterios de parada

- §3 no da 0: **no se mergea** (el cajero perdería el Club).
- La guarda frena (md5 de una función o de una política distinto): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 243 con su `name`.
- `pol_243` ≠ 17, `pol_091` ≠ 0, `fichas` cambia, o el cajero simulado devuelve `{}` o 0 fichas.

## 7. Vuelta atrás

`scripts/sql/243_rollback.sql` (una transacción): las 17 políticas de la 176 tal cual, las seis funciones de vuelta a la
091, los cuatro filtros como al 10-dic, borra `club_mis_locales`; comprueba md5 de los 10 cuerpos, de las 17 políticas y
el `with_check` de `club_contacto_gerencia`. No toca datos (las filas de `profile_locations` del §3 se quedan: son
correctas igual). **En el mismo momento**, un PR que revierte el código de la app (el selector usa `club_mis_locales`).
Regla 10: si la 243 ya está en el ledger de prod, su `.sql` no se borra de `main`: la vuelta atrás va como migración nueva
con este contenido (sin el delete del ledger).

## 8. Orden

1. Carga del §3 (firma aparte, coordinador) y su verificación = 0.
2. Firma del dueño sobre el SHA (y verificador independiente sobre ese SHA).
3. Ventana D1 (regla 3). Traer `main` si hace falta (regla 15: re-firma si cambia el SHA).
4. Merge → Branching aplica la 243 → humo §5 → bitácora acá y ⚡ARRANQUE. Alinear staging cuando haga falta.
5. Validación física (owner y cajero). «Cerrá y abrí la app» antes (R47).

## 9. Firma y bitácora

| Fecha y hora (-06:00) | Quién | Qué | SHA |
|---|---|---|---|
| | | | |
