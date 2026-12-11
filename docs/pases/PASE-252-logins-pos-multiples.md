# Pase a PROD de la mig 252 (Empleados: varios logins del PoS por empleado) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema y permisos (dos tablas, una vista, un disparador en `employees`, dos funciones nuevas y
cuatro funciones reemplazadas que leen ventas). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza
del PR.

Formato de `PASE-245`. Vía: **merge → Branching** (regla 1: nada a mano en prod; sin Edge, sin secretos, sin cron; nada
bajo `supabase/functions/`). Rama `claude/empleados-logins-multiples` sobre `main` `db67a72`. Responsables: ejecución =
sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde; verificador independiente de
esquema, permisos y ventas recomendado). **Validación física: sí** (pantalla Admin → Empleados; paso 9).
Número: 252, bloque nuevo `operacion3` (250–299) **pendiente de ratificar por el dueño** (el 200–249 se llenó con la 249).
Orden con otros PR: independiente de la 247–251; si alguna entra antes, `ultimo_ledger_prod` sube y esta rama solo trae
`main` (sin tocar la 252).

## 1. Qué pasa y qué no

**Pasa:**
- `employee_pos_logins`: un login vigente (`hasta` null) es de **un solo** empleado (índice único). La fila `principal`
  es espejo de `employees.pos_login`, que sigue siendo el principal (lo leen la app, las Edge, el Club y el historial de
  la 150). Carga: el principal de cada empleado que lo tiene (hoy 21 filas en prod), sin bitácora.
- `employee_pos_logins_bitacora` (inmutable; sin FK: la historia queda aunque se borre el empleado). La leen owner y manager.
- Vista `pos_login_empleado` (security_invoker): la lectura única «login vigente → empleado».
- Disparador `trg_employee_pos_logins_sincroniza` (after insert/update of `pos_login` en `employees`): cierra el principal
  viejo y abre el nuevo; rechaza un principal que ya es adicional de otro empleado; no deja sin principal a quien tiene
  adicionales (así `employees_borrado_guardia` de la 092 sigue cubriendo a todo empleado con login).
- `employee_pos_login_agregar(empleado, login, motivo)` y `employee_pos_login_quitar(...)`: owner o manager activos; 3
  dígitos; un login de otro empleado se rechaza; a un empleado sin principal, el login entra como principal y solo lo hace
  el owner; un manager no se cambia sus propios logins; el principal no se quita por acá. SECURITY DEFINER, `search_path`
  fijo, anon nada.
- Reemplazadas (lo de antes primero; el adicional solo completa: **con un solo login, idéntico**):
  `pos_mis_logins` (191) · `pos_nombres_por_login` (191) · `pos_persona_clave` (194; pasa de immutable a stable porque
  ahora lee la vista) · `club_pedidos_abiertos__nucleo` (150).
- App: Admin → Empleados muestra «Logins del PoS: 946, 945 (+ agregar)» y el aviso «Login … sin empleado: asignar» también
  al manager, con la opción de agregarlo a un empleado que ya tiene login. Ventas, Equipo, ICP y Mi Rendimiento suman las
  cuentas de los dos logins en una sola persona (por `getSaloneroNombres` y por `pos_persona_clave`).

**No pasa:** ninguna propina, pago, cierre ni sagrado; I5: no escribe `cash_movements`. **La segregación del Club no
cambia** (`club_excepcion_segregacion` y `club_excepcion_actor` siguen con el principal, que cambia solo el owner: una
factura de un adicional queda «sin mapa» → la resuelve el owner, como hoy). `pos_mi_competencia` no cambia (toma el
principal y `pos_persona_clave` ya junta). Las Edge `cierre-email` y `monthly-report` siguen nombrando solo por el
principal (pendiente aparte: tocarlas es otro pase, regla 2). Nada sale a internet desde la base.

**Qué ve el personal:** owner y manager, en Admin → Empleados, la línea «Logins del PoS: …» en cada empleado con login y
el aviso de logins sin empleado (antes, solo el owner). El salonero con dos logins ve en «Mi Rendimiento» las cuentas de
los dos.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/252_empleados_logins_pos_multiples.sql`: anotar al firmar
  (`git hash-object`, 12 caracteres).
- Guarda R13 (md5 de `prosrc`, leída en PROD y staging en solo lectura el 11-dic, ledger prod 246 / staging 249, iguales):
  `pos_mis_logins` `29ee56b1aa46834b47615af9d815fa8f` · `pos_nombres_por_login` `aadf9245e6e015242061b58257c1a9d2` ·
  `pos_persona_clave` `57d08a6d3e560b86443a3c72ca8171d7` · `club_pedidos_abiertos__nucleo` `02e46cd2d9f30bf9ffbb2cd80c657b59`
  · de las que depende sin tocarlas: `club_employees_pos_login_guardia` `2c5179be930a3f541cd4c2f386456989` ·
  `employees_borrado_guardia` `a67524d8cb5491eb0c4a190c7165f87e`.
- Sagrados: `tipCalculations.ts` `7603ba5a` · `cashUtils.ts` `b597c697` · `cierrePozo.ts` `bf22ee44` (sin cambios).

## 3. Lecturas previas en prod (solo lectura, 11-dic)

| Dato | Valor |
|---|---|
| Ledger | 246 |
| Empleados · con login principal | 52 · 21 (todos de 3 dígitos, sin espacios) |
| El login viejo (el del caso) | sin empleado; 6 facturas como salonero (7 y 8-dic) |
| El login nuevo | 1 empleado, activo, sin perfil vinculado; 0 facturas todavía |
| `employee_pos_logins` | no existe |

**P2** (staging, ~42 000 facturas, 12 empleados con login y 3 adicionales ficticios, transacción descartada):
`pos_rend_base` de 401 días (2 634 filas) 1,8 s antes → 1,0 s después (caché caliente: sin regresión medible);
`pos_rend_productos` 401 días 3,3 s; `pos_rend_base` de la ventana del año anterior 2,2 s.

## 4. Pruebas

- **Staging** (`hwiatgic…`, conector, ledger 249, una transacción que aborta siempre, datos ficticios):
  `scripts/sql/252_pruebas.sql` con migración y vuelta atrás → **38/38**. Incluye el **oráculo**: antes de aplicar se
  cargan logins principales a 12 empleados (los 12 códigos de salonero con más facturas de 400 días, leídos de los datos)
  y se compara la huella de `pos_rend_base` (400 días), `pos_rend_productos` (120 días), `pos_persona_clave` de cada código
  × 4 días, `pos_nombres_por_login` (owner) y `pos_mis_logins` + `pos_ventas_tickets_rango` de un salonero: **idénticas**.
- **Mutaciones** (`scripts/sql/252_mutaciones_staging.sql`, una corrida, sin y con cada una en subtransacción) → **9/9
  muerden**: login repetido (función + índice; e insert directo), no suma, cajero asigna, manager a sí mismo, oráculo de
  `pos_mis_logins`, oráculo de `pos_nombres_por_login`, quitar el principal, dejar sin principal con adicionales.
- **App** (Gate): `posNdf.logins252.test.ts` y `EmployeeList.posLogin.test.tsx` (6 mutaciones anotadas en el PR).

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                  -- antes 246 (o más) · después 252
       (select count(*) from supabase_migrations.schema_migrations where version = '252') as fila_252, -- antes 0 · después 1 (con su name)
       to_regclass('public.employee_pos_logins') is not null as tabla,                               -- antes false · después true
       to_regprocedure('public.employee_pos_login_agregar(uuid,text,text)') is not null as agregar,  -- antes false · después true
       (select left(md5(prosrc), 8) from pg_proc where oid = 'public.pos_mis_logins()'::regprocedure) as mis,          -- antes 29ee56b1 · después el del repo
       (select left(md5(prosrc), 8) from pg_proc where oid = 'public.pos_persona_clave(text,date)'::regprocedure) as pc, -- antes 57d08a6d · después el del repo
       (select count(*) from public.employees where pos_login is not null) as con_login,              -- 21 = 21
       (select md5(coalesce(string_agg(b::text, '|' order by b::text collate "C"), ''))
          from public.pos_rend_base('santa-teresa', date '2026-11-01', date '2026-11-30') b) as base_nov; -- antes = después
rollback;
```

Después, además: `select count(*) from public.employee_pos_logins` = `con_login` y ninguna fila con `principal = false`.

## 6. Criterios de parada

- La guarda frena (md5 distinto o algo de la 252 ya existe): no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 252 con su `name`.
- `con_login` o `base_nov` cambian; `employee_pos_logins` no tiene exactamente una fila principal por empleado con login.

## 7. Vuelta atrás

`scripts/sql/252_rollback.sql` (una transacción): devuelve `pos_mis_logins`, `pos_nombres_por_login`, `pos_persona_clave`
(immutable) y `club_pedidos_abiertos__nucleo` letra por letra (los comprueba por md5) y borra RPC, disparador, vista,
bitácora y tabla. Se para si hay logins adicionales vigentes (sus cuentas volverían a quedar «sin empleado») salvo
`set local satori.rollback_252 = 'forzar'`; antes de forzar, exportar la bitácora al PASE. No toca `employees.pos_login`.
Regla 10: con la 252 en el ledger, su `.sql` se queda en `main` y la vuelta atrás va como migración nueva con este cuerpo;
en el mismo momento se revierte el código de la app. Probada en staging dentro de la batería (caso 12).

## 8. Carga de datos (DESPUÉS del merge, con firma; no va en la migración)

El caso real: al empleado activo cuyo login principal es el **nuevo** se le agrega el **viejo** como login adicional. Los
dos números los pasa el coordinador por el chat (handoff del proyecto), no van al repo.

- **Opción A (recomendada, sin SQL en prod):** el dueño, en la app (Admin → Empleados), en la fila de ese empleado toca
  «(+ agregar)», escribe el login viejo y toca «Agregar». Queda en la bitácora con su usuario. Es además la validación
  física del paso 9.
- **Opción B (coordinador, con firma «Carga 252»):** una transacción en prod con los dos valores reemplazados:

```sql
begin;
do $c$
declare v_emp uuid; v_n int;
begin
  select count(*), min(id::text)::uuid into v_n, v_emp from public.employees where pos_login = '<NUEVO>' and is_active;
  if v_n <> 1 then raise exception 'carga 252: el login nuevo no es de exactamente un empleado activo (%)', v_n; end if;
  if exists (select 1 from public.employee_pos_logins where login = '<VIEJO>' and hasta is null) then
    raise exception 'carga 252: el login viejo ya es de alguien';
  end if;
  insert into public.employee_pos_logins (employee_id, login, principal) values (v_emp, '<VIEJO>', false);
  insert into public.employee_pos_logins_bitacora (accion, employee_id, login, actor, rol, motivo)
  values ('alta', v_emp, '<VIEJO>', null, 'sistema', 'Carga PASE-252 con firma del dueño');
end $c$;
commit;
```

Después (solo lectura): el login viejo ya no sale en el aviso «sin empleado» y `pos_persona_clave('<VIEJO>', null)` =
`'<NUEVO>'` (como service_role, o mirando Ventas → Equipo: una sola fila con las 6 facturas del 7 y 8-dic sumadas).

## 9. Validación física (dueño)

1. Admin → Empleados, como owner: el empleado del caso muestra «Logins del PoS: <NUEVO>, <VIEJO>».
2. El aviso «Login del PoS <VIEJO> sin empleado: asignar» ya no aparece.
3. Ventas → Equipo del 7 y 8-dic: las cuentas del login viejo salen con el nombre del empleado.
4. Como manager (si hay uno a mano): ve la línea «Logins del PoS» y el aviso; en su propia fila no aparece «(+ agregar)».

## 10. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Ratificar el bloque 250–299 | dueño | | |
| Firma sobre el SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge → Branching | coordinador | | |
| Humo después | coordinador | | |
| Carga 252 (A o B) | dueño / coordinador | | |
| Validación física | dueño | | |
