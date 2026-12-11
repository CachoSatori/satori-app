# Pase a PROD de la mig 252 (Empleados: varios logins del PoS por empleado, únicos por local) — SIN FIRMA

⛔ **DECISIÓN DEL DUEÑO:** esquema, permisos y lecturas de ventas (dos tablas, una vista, un disparador en `employees`,
se borra un índice único de la 062, tres funciones nuevas, nueve reemplazadas, dos borradas). **Sin Edge** (ronda 3:
las Edge por local van en un PR aparte, ver §1). No se mergea ni se aplica sin su firma por chat sobre el SHA de cabeza del PR.

Formato de `PASE-245`. Vía: **merge → Branching** (regla 1: nada a mano en prod; nada bajo `supabase/functions/`; sin
secretos, sin cron). Rama `claude/empleados-logins-multiples` (al día con `main`, que ya trae la 247–251).
Responsables: ejecución = sesión coordinadora del día · control = el dueño (firma por chat sobre el SHA, Gate verde;
verificador independiente de esquema, permisos y ventas). **Validación física: sí** (Admin → Empleados; paso 9).
Número: 252, bloque `operacion3` (250–299) **ratificado por el dueño el 11-dic** (250 puente, 251 ubicar, 252 logins).
Orden: la 247–251 ya están en prod (ledger prod 251); la 252 es la siguiente, sin renumerar nada.

## 0. Decisiones del dueño (11-dic) que fija esta ronda

- **D1 · Quién asigna logins adicionales:** el owner; el manager **solo a empleados de SU local** (el del empleado), en
  la base (`puede_ver_local_estricto`, 244), no solo en la pantalla. El manager sigue sin tocar sus propios logins. El
  principal (`employees.pos_login`) sigue siendo solo del owner (guardia de la 150).
- **D2 · Unicidad:** el login es único **por local** (local + login), no global. Ningún lado usa un local por defecto:
  todo lo que busca un empleado por login filtra también por el local de la factura.

## 1. Qué pasa y qué no

**Pasa (base):**
- `_empleado_local(empleado)`: `employees.location_id`; si está vacío, el ÚNICO local de su perfil; si no, ninguno.
- `employee_pos_logins` (local, login, empleado; vigente = `hasta` null): índice único **(location_id, login)** vigente
  y un principal vigente por empleado. Carga: el principal de cada empleado con login, en su local; si el empleado no
  tiene local (prod: 11 inactivos), el **único** local donde ese login facturó. Si a alguno no se le encuentra local,
  **se para sin tocar nada**. Prod 11-dic (solo lectura): 21 con login → 10 por su local, 11 por sus facturas, 0 sin local.
- Se borra `employees_pos_login_key` (único GLOBAL, 062), con guarda de su definición exacta.
- `employee_pos_logins_bitacora` (inmutable, con local). La leen owner y manager.
- Vista `pos_login_empleado` (security_invoker): local, login, empleado, principal.
- Disparador en `employees` (`pos_login` y `location_id`): el principal abre su fila en el local del empleado (sin
  local: «elegilo en la ficha»); rechaza un login vigente de otro empleado **en ese local**; no deja sin principal a
  quien tiene adicionales; no deja cambiar de local a quien tiene logins vigentes de otro local.
- `employee_pos_login_agregar` / `_quitar`: owner, o manager con el local del empleado entre los suyos (D1); 3 dígitos;
  nunca los suyos; el principal no se quita por acá; sin local, no hay login.
- Lecturas por local (D2): nuevas `pos_mis_logins_locales()`, `pos_persona_clave(código, día, local)` (un adicional
  vigente en ESE local cuenta como el principal de su empleado; después el alias histórico de la 194, que no se toca) y
  `pos_nombres_por_login(local)`. Reemplazadas (guarda md5 R13; el resto del cuerpo, letra por letra igual):
  `pos_rend_base`, `pos_rend_productos` (además, la clave se calcula una vez por factura), `pos_rend_yo`,
  `pos_mi_competencia`, `pos_ventas_tickets_rango`, `pos_ventas_lineas`, `club_pedidos_abiertos__nucleo`,
  `club_excepcion_actor`, `club_excepcion_segregacion` (la segregación sigue con el **principal**, ahora del local de la
  excepción). Borradas (globales, sin llamadas): `pos_mis_logins()`, `pos_nombres_por_login()`.

**Pasa (app):** `getSaloneroNombres(local)` (Ventas, Equipo, ICP, En vivo, Lentes, días del PoS); el vínculo
empleado → ventas usa siempre el nombre propio del empleado; Admin → Empleados: «Logins del PoS (Santa Teresa): 946, 945
(+ agregar)», aviso «Login del PoS 041 de Santa Teresa sin empleado: asignar» por local (el manager, solo sus locales),
«Local» al cargar un login.

**Siguiente PR, con firma propia, después de la 252:** Edge `cierre-email` y `monthly-report` con nombres del local
(rama `claude/edge-nombres-por-local`, sin PR todavía; `monthly-report` cae al mapa de antes si la vista no está). No
hacen falta hasta que Nosara entre: las Edge de hoy leen `employees.pos_login`, que sigue existiendo, y dan lo mismo
para Santa Teresa (verificador, 13/13).

**Aviso (verificador, ronda 2):** 15 empleados de prod no tienen local en la ficha (`location_id`). La carga los resuelve
(por perfil o por facturas), pero a los que no tienen perfil con un solo local no se les puede cambiar el login hasta
elegirles el local en «Editar» (la pantalla lo pide).

**No pasa:** propinas, pagos, cierres, sagrados; I5: no escribe `cash_movements`. `mis_locales` (091),
`club_employees_pos_login_guardia` (150), `employees_borrado_guardia` (092) y `pos_persona_clave(text,date)` (194) no se
tocan. Nada sale a internet desde la base.

**Qué ve el personal:** owner y manager en Admin → Empleados (arriba). El salonero con dos logins ve en «Mi
Rendimiento» las cuentas de los dos. Con un login por empleado (hoy), ninguna cifra cambia.

## 2. SHA y huellas

- Cabeza del PR: la del PR al firmar. Blob de `supabase/migrations/252_empleados_logins_pos_multiples.sql`: anotar al
  firmar (`git hash-object`, 12 caracteres).
- Guarda R13 (md5 de `prosrc`, leídos en PROD y staging el 11-dic, iguales): `pos_mis_logins` 29ee56b1 ·
  `pos_nombres_por_login` aadf9245 · `pos_rend_base` 74dbd497 · `pos_rend_productos` 661de21e · `pos_rend_yo` bd81b95d ·
  `pos_mi_competencia` a184e832 · `pos_ventas_tickets_rango` c05063fa · `pos_ventas_lineas` 45c9b378 ·
  `club_pedidos_abiertos__nucleo` 02e46cd2 · `club_excepcion_actor` 02b16fe8 · `club_excepcion_segregacion` 13a79c37 ·
  sin tocar: `pos_persona_clave(text,date)` 57d08a6d · `club_employees_pos_login_guardia` 2c5179be ·
  `employees_borrado_guardia` a67524d8 · `puede_ver_local_estricto` 0fe18cdc · `mis_locales_estricto` 991346f6
  (completos en la guarda del `.sql`).
- Edge: ninguna en este pase (Branching reempaqueta igual: comparar contenido, lección (a) de ESTADO).
- Sagrados: sin cambios.

## 3. Lecturas previas en prod (solo lectura, 11-dic)

| Dato | Valor |
|---|---|
| Ledger | 251 (prod, 11-dic; la 247–251 ya aplicadas) |
| Contexto 11-dic (carga 14) | Se cargó `location_id = 'santa-teresa'` en los 43 empleados que lo tenían vacío: hoy los 52 empleados tienen local. La carga de la 252 resuelve todos por la ficha (21 con login, ninguno por facturas) y la guarda «sin local» no se activa; el resultado no cambia |
| Empleados con login principal | 21 (todos de 3 dígitos, sin espacios); 10 activos con local, 11 inactivos sin local (todos facturaron en un solo local) |
| Managers activos con local asignado | 1 de 1 (los inactivos no cuentan) |
| `employees_pos_login_key` | `UNIQUE (pos_login) WHERE pos_login IS NOT NULL` (la de la 062) |
| Facturas cerradas de Santa Teresa, 90 días | ~2 300 (≈ staging) |

## 4. Pruebas

- **Staging** (`hwiatgic…`): se corrió la vuelta atrás de la 252 vieja (md5 de vuelta = prod) y se sacó su fila; se
  aplicó la 252 nueva desde el archivo con su fila (`252 empleados_logins_pos_multiples`). md5 de los 17 cuerpos de la
  base = archivo (17/17).
- **Batería** `scripts/sql/252_pruebas.sql` (sobre la 252 aplicada, una transacción que siempre aborta, datos
  ficticios) → **34/34 casos** y **9/9 mutaciones muerden** (manager de otro local en agregar y en quitar · unicidad
  global · nombres sin local · tickets sin local · clave sin local · líneas sin local · cambio de local con logins ·
  dos logins que no suman).
- **Números idénticos (90 días, Santa Teresa, 12 empleados ficticios con los 12 logins de más facturas):**

| Medición | Resultado |
|---|---|
| Clave de persona por factura: por local (nueva) vs. de antes | 2 243 facturas, 0 diferencias |
| Ventas por persona: por local vs. `employees.pos_login` | 13 personas, 0 diferencias (facturas y monto) |
| Nombres: `pos_nombres_por_login(local)` vs. de antes | iguales |
| Facturas del salonero (`tickets_rango`) y Mi Rendimiento (`pos_rend_yo`) | iguales |
| Con un 2.º login (caso C): la persona = suma de los dos | sí (redondeo por día: 1 colón; pax exactos) |
| Mismo login en otro local para otra persona | `pos_rend_base` de Santa Teresa sin ningún cambio; nombres separados; el salonero de Nosara ve 0 facturas y 0 líneas de Santa Teresa |

- **P2** (staging ≈ prod en volumen): `pos_rend_base` 90 días 117 ms; `pos_rend_productos` 90 días 98 ms. 400 días:
  `pos_rend_productos` 2,0 s (antes 2,3 s), `pos_rend_base` 0,9 s.
- **Vuelta atrás** probada en staging dentro de una transacción descartada: «252-ROLLBACK-OK» (los 12 md5 y el índice
  de la 062 de vuelta).
- **App** (Gate): `posNdf.logins252.test.ts`, `EmployeeList.posLogin.test.tsx`, `vinculoEmpleado.test.ts`,
  `ventasEnVivoDatos.cache.test.ts`.

## 5. Humo antes y después (prod, solo lectura)

```sql
begin read only;
select (select max(version) from supabase_migrations.schema_migrations) as ledger,                   -- antes 251 (o más) · después 252
       (select count(*) from supabase_migrations.schema_migrations where version = '252') as fila_252,  -- antes 0 · después 1 (con su name)
       to_regclass('public.employee_pos_logins') is not null as tabla,                                -- antes false · después true
       to_regclass('public.employees_pos_login_key') is null as sin_indice_global,                    -- antes false · después true
       to_regprocedure('public.pos_mis_logins()') is null as sin_global_191,                          -- antes false · después true
       (select left(md5(prosrc), 8) from pg_proc where oid = 'public.pos_persona_clave(text,date)'::regprocedure) as pc2, -- 57d08a6d = 57d08a6d
       (select count(*) from public.employees where pos_login is not null) as con_login,               -- 21 = 21
       (select md5(coalesce(string_agg(b::text, '|' order by b::text collate "C"), ''))
          from public.pos_rend_base('santa-teresa', date '2026-11-01', date '2026-11-30') b) as base_nov; -- antes = después
rollback;
```

Después, además: `select location_id, count(*) from public.employee_pos_logins group by 1` = solo `santa-teresa` 21,
todas principales.

## 6. Criterios de parada

- La guarda frena (md5 distinto, índice distinto, algo de la 252 ya existe) o la carga no encuentra el local de algún
  empleado con login: no se toca nada; se rehace el paquete.
- Supabase Preview no queda en success, o el ledger no tiene exactamente 1 fila 252 con su `name`.
- `con_login` o `base_nov` cambian; `employee_pos_logins` no tiene exactamente un principal por empleado con login.

## 7. Vuelta atrás

`scripts/sql/252_rollback.sql` (una transacción): devuelve las nueve funciones reemplazadas letra por letra (una,
`club_excepcion_segregacion`, sobre su cuerpo vivo: un comentario de la 150 tiene un nombre de persona y no se copia a
`scripts/`), recrea `pos_mis_logins()` y `pos_nombres_por_login()` con sus permisos y el índice único global de la 062,
borra lo nuevo y lo comprueba por md5. Se para si hay adicionales vigentes (salvo `satori.rollback_252 = 'forzar'`,
exportando antes la bitácora al PASE) o si el mismo login ya está en dos empleados de locales distintos (no se fuerza).
Regla 10: con la 252 en el ledger, su `.sql` se queda en `main` y la vuelta atrás va como migración nueva; en el mismo
momento se revierte la app.

## 8. Carga de datos (DESPUÉS del merge, con firma; no va en la migración)

El caso real: al empleado activo cuyo login principal es el **nuevo** se le agrega el **viejo** como adicional (los dos
números los pasa el coordinador por el chat, no van al repo).

- **Opción A (recomendada, sin SQL en prod):** el dueño, en Admin → Empleados, en la fila de ese empleado toca
  «(+ agregar)», escribe el login viejo y toca «Agregar». Queda en la bitácora con su usuario. Es además la validación
  física del paso 9.
- **Opción B (coordinador, con firma «Carga 252»):** una transacción en prod con los dos valores reemplazados:

```sql
begin;
do $c$
declare v_emp uuid; v_loc text; v_n int;
begin
  select count(*), min(e.id::text)::uuid into v_n, v_emp from public.employees e where e.pos_login = '<NUEVO>' and e.is_active;
  if v_n <> 1 then raise exception 'carga 252: el login nuevo no es de exactamente un empleado activo (%)', v_n; end if;
  select location_id into v_loc from public.employee_pos_logins where employee_id = v_emp and principal and hasta is null;
  if v_loc is distinct from 'santa-teresa' then raise exception 'carga 252: el principal no está en santa-teresa (%)', v_loc; end if;
  if exists (select 1 from public.employee_pos_logins where location_id = v_loc and login = '<VIEJO>' and hasta is null) then
    raise exception 'carga 252: el login viejo ya es de alguien en ese local';
  end if;
  insert into public.employee_pos_logins (employee_id, location_id, login, principal) values (v_emp, v_loc, '<VIEJO>', false);
  insert into public.employee_pos_logins_bitacora (accion, employee_id, location_id, login, actor, rol, motivo)
  values ('alta', v_emp, v_loc, '<VIEJO>', null, 'sistema', 'Carga PASE-252 con firma del dueño');
end $c$;
commit;
```

Después (solo lectura): el login viejo ya no sale en el aviso y `pos_persona_clave('<VIEJO>', null, 'santa-teresa')` =
`pos_persona_clave('<NUEVO>', null)` (como service_role, o en Ventas → Equipo: una sola fila con las facturas de los dos).

## 9. Validación física (dueño)

1. Admin → Empleados, como owner: el empleado del caso muestra «Logins del PoS (Santa Teresa): <NUEVO>, <VIEJO>».
2. El aviso «Login del PoS <VIEJO> de Santa Teresa sin empleado: asignar» ya no aparece.
3. Ventas → Equipo del 7 y 8-dic: las cuentas del login viejo salen con el nombre del empleado.
4. Como manager de Santa Teresa: ve «(+ agregar)» en los empleados de Santa Teresa y no en su propia fila.
5. «+ Agregar» con un login y sin local: dice «Elegí el local del empleado…» y no guarda.

## 10. Firma y bitácora

| Paso | Quién | Cuándo (-06:00) | Resultado |
|---|---|---|---|
| Bloque 250–299 | dueño | 11-dic | ratificado |
| Firma sobre el SHA | dueño | | |
| Humo antes | coordinador | | |
| Merge → Branching | coordinador | | |
| Humo después | coordinador | | |
| Carga 252 (A o B) | dueño / coordinador | | |
| Validación física | dueño | | |
