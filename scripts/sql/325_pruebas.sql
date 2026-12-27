-- 325_pruebas · El puesto del turno, el turno cerrado que no se escribe por la API y «Eliminar» con motivo. UNA transacción descartada, sobre
-- una base con la 318 (y la 319): arma turnos viejos, aplica la 325, corre los casos y las mutaciones, aplica el rollback y termina en un
-- error que descarta todo. Nunca prod. Se arma con 325_pruebas.py. Resultado: «325-OK …» o «325-FALLAN …». Todo ficticio, en locales propios.
begin;
create temp table _antes325 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
create temp table _pol325 on commit drop as select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public';
create temp table _r325 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r325 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k325 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language plpgsql as $f$
declare v uuid; begin
  select id into v from _k325 where k = p_k;
  if v is null then insert into _k325 (k) values (p_k) returning id into v; end if; return v; end $f$;

-- ── gente ──
select pg_temp.k(x) from unnest(array['OW', 'CO', 'MA', 'MB', 'CA', 'C2', 'CB', 'SA', 'IN']) x;
insert into public.locations (id, name) values ('p325z', 'Local Ficticio 325 Z'), ('p325y', 'Local Ficticio 325 Y');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 325 ' || k)::jsonb from _k325;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('CA', 'cajero', true), ('C2', 'cajero', true),
               ('CB', 'cajero', true), ('SA', 'salonero', true), ('IN', 'manager', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k325);
insert into public.profile_locations (profile_id, location_id, principal)
  select pg_temp.k(k), l, true from (values ('MA', 'p325z'), ('MB', 'p325y'), ('CA', 'p325z'), ('C2', 'p325z'), ('CB', 'p325y'), ('SA', 'p325z'), ('IN', 'p325z')) x(k, l);
insert into public.role_tip_points (role, points) values ('manager', 3), ('cajero', 3), ('salonero', 10), ('barman', 5), ('barback', 4), ('runner', 3), ('cocina', 5)
  on conflict (role) do update set points = excluded.points;
-- A y C salón · B barman · K cocina · R runner · E hoy salonero (antes barback) · I hoy barman (antes salonero)
insert into public.employees (id, full_name, role, is_active, location_id, profile_id)
  select pg_temp.k(k), k || ' Ficticio', rol::public.user_role, true, 'p325z', case when k = 'A' then pg_temp.k('SA') end
    from (values ('A', 'salonero'), ('C', 'salonero'), ('B', 'barman'), ('K', 'cocina'), ('R', 'runner'), ('E', 'salonero'), ('I', 'barman')) x(k, rol);

-- ── turnos YA cerrados, de antes de la 325 ──
-- filas: persona:horas:puntos:pago:propina:cubre
create function pg_temp.viejo(p text, p_dia date, p_ef numeric, p_barra numeric, p_total numeric, p_filas text) returns void language plpgsql as $f$
declare x text; c text[]; begin
  insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, status, opened_by, closed_by, pool_efectivo_crc, pool_barra_electronico_crc, pool_total_crc, location_id, created_at, updated_at)
    values (pg_temp.k(p), p_dia, 'PM', 500, 'closed', pg_temp.k('OW'), pg_temp.k('CA'), p_ef, p_barra, p_total, 'p325z', '2026-06-01', '2026-06-02');
  foreach x in array string_to_array(p_filas, ' ') loop
    c := string_to_array(x, ':');
    insert into public.tip_entries (session_id, employee_id, hours_worked, points, payout_crc, tip_amount_crc, covered_role, updated_at)
      values (pg_temp.k(p), pg_temp.k(c[1]), c[2]::numeric, c[3]::numeric, c[4]::numeric, c[5]::numeric, nullif(c[6], ''), '2026-06-02');
  end loop; end $f$;
select pg_temp.viejo('v1', '2026-06-01', 96000, 8000, 124000, 'A:8:80:40000:20000: C:8:80:40000:0: E:8:32:20000:0: B:8:40:24000:0:');      -- con barra: E cobró barra con 4 puntos
select pg_temp.viejo('v2', '2026-06-02', 92000, 0, 92000, 'A:8:80:40000:0: K:8:40:20000:0: B:8:40:20000:0: R:8:24:12000:0:');               -- sin barra: Cocina y Barman valen 5
select pg_temp.viejo('v3', '2026-06-03', 60000, 4000, 64000, 'A:8:80:40000:0: R:8:40:24000:0:barman');                                      -- R cubrió barra
select pg_temp.viejo('v4', '2026-06-04', 60000, 0, 60000, 'A:8:80:40001:0: K:8:40:19999:0:');                                               -- no da lo pagado
select pg_temp.viejo('v5', '2026-03-04', 60000, 0, 60000, 'A:8:80:40000:0: K:8:40:20000:0:');                                               -- carga inicial
select pg_temp.viejo('v6', '2026-06-06', 60000, 0, 60000, 'A:8:0:0:0:');                                                                    -- pozo y cero puntos
select pg_temp.viejo('v7', '2026-06-07', 50000, 0, 90000, 'I:8:80:60000:40000: K:8:40:30000:0:');                                           -- I era salonero con propina propia: hoy está en barra
select pg_temp.viejo('v8', '2026-06-08', 40000, 0, 60000, 'A:8:80:40000:20000: K:8:40:20000:0:');
select pg_temp.viejo('v9', '2026-06-09', 68000, 0, 68000, 'A:8:56:28000:0: C:8:80:40000:0:');                                             -- 7 puntos: hoy no los vale ningún puesto
select pg_temp.viejo('v10', '2026-06-10', 36000, 0, 36000, 'E:8:32:16000:0: K:8:40:20000:0:');                                            -- E: ¿barback, o el salonero valía 4?
create temp table _huella325 on commit drop as select 'e' as t, e.id, to_jsonb(e) as j from public.tip_entries e union all select 's', s.id, to_jsonb(s) from public.tip_sessions s;
-- @@325@@
create function pg_temp.foto(p text) returns text language sql set work_mem = '4MB' as $f$
  select string_agg(k.k || ':' || coalesce(e.rol_cierre::text, '?') || ':' || coalesce(trim_scale(e.pts_rol_cierre)::text, '?') || ':' || coalesce(e.rol_cierre_origen, '?'), ' ' order by k.k)
    from public.tip_entries e join _k325 k on k.id = e.employee_id where e.session_id = pg_temp.k(p) $f$;
select pg_temp.r('V01 con barra: cada uno en el puesto de ese día (E barback, aunque hoy es salonero)', x = 'A:salonero:10:deducido B:barman:5:deducido C:salonero:10:deducido E:barback:4:deducido', x) from pg_temp.foto('v1') x;
select pg_temp.r('V02 sin barra: Cocina, Barman y los de 3 puntos quedan SIN puesto, con sus puntos', x = 'A:salonero:10:deducido B:?:5:? K:?:5:? R:?:3:?', x) from pg_temp.foto('v2') x;
select pg_temp.r('V03 quien cubrió: el puesto cubierto', x = 'A:salonero:10:deducido R:barman:5:deducido', x) from pg_temp.foto('v3') x;
select pg_temp.r('V04 el que no da lo pagado, el de la carga inicial y el de cero puntos: nada', pg_temp.foto('v4') = 'A:?:?:? K:?:?:?' and pg_temp.foto('v5') = 'A:?:?:? K:?:?:?' and pg_temp.foto('v6') = 'A:?:?:?', pg_temp.foto('v4') || pg_temp.foto('v5') || pg_temp.foto('v6'));
select pg_temp.r('V04b los puntos de algún puesto cambiaron: ningún puesto deducido en ese turno; E, en duda si era barback o el salonero valía otra cosa: tampoco', pg_temp.foto('v9') = 'A:?:7:? C:?:10:?' and pg_temp.foto('v10') = 'E:?:4:? K:?:5:?', pg_temp.foto('v9') || pg_temp.foto('v10'));
select pg_temp.r('V05 pasó de salón a barra: ese día, salón', x like 'I:salonero:10:deducido%', x) from pg_temp.foto('v7') x;
select pg_temp.r('V06 ninguna fila vieja cambió nada más (ni updated_at)', not exists (
  select 1 from _huella325 h left join (select 'e' t, e.id, to_jsonb(e) - array['rol_cierre', 'rol_cierre_origen', 'pts_rol_cierre'] j from public.tip_entries e union all select 's', s.id, to_jsonb(s) from public.tip_sessions s) n using (t, id) where n.j is distinct from h.j));
select pg_temp.r('V07 los disparadores de tip_entries quedaron prendidos', (select bool_and(tgenabled = 'O') from pg_trigger where tgrelid = 'public.tip_entries'::regclass));

-- ── herramientas ──
-- como X: lo que devuelve, o {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_quien text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; v uuid := case when p_quien <> 'anon' then pg_temp.k(p_quien) end; begin
  if v is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute p_sql into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true); return jsonb_build_object('error', sqlstate || ':' || sqlerrm); end $f$;
-- una escritura directa como X: cuántas filas tocó, o el código del rechazo
create function pg_temp.api(p_quien text, p_sql text) returns text language sql as $f$
  select coalesce(left(r->>'error', 5), r #>> '{}') from pg_temp.como(p_quien, 'with q as (' || p_sql || ' returning 1) select to_jsonb(count(*)) from q') r $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create temp table _t325 (t text primary key, n serial) on commit drop;
create function pg_temp.dia(p text) returns date language sql set work_mem = '4MB' as $f$ select date '2027-01-01' + n from _t325 where t = p $f$;
-- abre un turno como X y carga filas (persona:horas:propina:cubre), por la API, como la app
create function pg_temp.abre(p text, p_quien text, p_filas text, p_ef numeric default 0, p_barra numeric default 0, p_creado interval default '1 hour') returns text language plpgsql as $f$
declare x text; c text[]; o text; begin
  insert into _t325 (t) values (p);
  o := pg_temp.api(p_quien, format('insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, opened_by, status, pool_efectivo_crc, pool_barra_electronico_crc, location_id, created_at) values (%L, %L, ''PM'', 500, %L, ''open'', %s, %s, ''p325z'', now() + %L::interval)',
    pg_temp.k(p), pg_temp.dia(p), pg_temp.k(p_quien), p_ef, p_barra, p_creado));
  foreach x in array string_to_array(p_filas, ' ') loop
    c := string_to_array(x, ':');
    o := o || pg_temp.api(p_quien, format('insert into public.tip_entries (session_id, employee_id, hours_worked, tip_amount_crc, covered_role) values (%L, %L, %s, %s, %L)', pg_temp.k(p), pg_temp.k(c[1]), c[2], c[3], nullif(c[4], '')));
  end loop; return o; end $f$;
-- guarda el reparto (persona:puntos:pago) y cierra, en el orden de la app: pozo, pagos, cierre
create function pg_temp.cierra(p text, p_quien text, p_pagos text, p_total numeric) returns text language plpgsql as $f$
declare x text; c text[]; o text; begin
  o := pg_temp.api(p_quien, format('update public.tip_sessions set pool_total_crc = %s where id = %L', p_total, pg_temp.k(p)));
  foreach x in array string_to_array(p_pagos, ' ') loop
    c := string_to_array(x, ':');
    o := o || pg_temp.api(p_quien, format('update public.tip_entries set points = %s, payout_crc = %s where session_id = %L and employee_id = %L', c[2], c[3], pg_temp.k(p), pg_temp.k(c[1])));
  end loop;
  return o || pg_temp.api(p_quien, format('update public.tip_sessions set status = ''closed'', closed_by = %L where id = %L', pg_temp.k(p_quien), pg_temp.k(p))); end $f$;
-- el turno de siempre: A 8 h con propina 20.000, K y B 8 h, efectivo 60.000 → 160 puntos, ₡500 · A 40.000, K 20.000, B 20.000 · total 80.000
create function pg_temp.turno(p text, p_quien text default 'CA') returns text language sql as $f$
  select pg_temp.abre(p, p_quien, 'A:8:20000: K:8:0: B:8:0:', 60000) || '·' || pg_temp.cierra(p, p_quien, 'A:80:40000 K:40:20000 B:40:20000', 80000) $f$;
create function pg_temp.fila(p text, p_e text) returns public.tip_entries language sql set work_mem = '4MB' as $f$ select e from public.tip_entries e where session_id = pg_temp.k(p) and employee_id = pg_temp.k(p_e) $f$;
create function pg_temp.ses(p text) returns public.tip_sessions language sql set work_mem = '4MB' as $f$ select s from public.tip_sessions s where id = pg_temp.k(p) $f$;
create function pg_temp.cambia(p text, p_e text, p_quien text, p_set text) returns text language sql as $f$
  select pg_temp.api(p_quien, format('update public.tip_entries set %s where session_id = %L and employee_id = %L', p_set, pg_temp.k(p), pg_temp.k(p_e))) $f$;
create function pg_temp.sube(p text, p_e text, p_quien text, p_h numeric, p_crc numeric, p_cubre text default null) returns text language sql as $f$   -- el upsert de la cola vieja
  select pg_temp.api(p_quien, format('insert into public.tip_entries (session_id, employee_id, hours_worked, tip_amount_crc, tip_amount_usd, covered_role, client_op_id) values (%L, %L, %s, %s, 0, %L, gen_random_uuid())
    on conflict (session_id, employee_id) do update set hours_worked = excluded.hours_worked, tip_amount_crc = excluded.tip_amount_crc, tip_amount_usd = excluded.tip_amount_usd, covered_role = excluded.covered_role, client_op_id = excluded.client_op_id',
    pg_temp.k(p), pg_temp.k(p_e), p_h, p_crc, p_cubre)) $f$;
create function pg_temp.paga(p text, p_estado text default 'aprobado') returns void language sql as $f$
  insert into public.cash_movements (id, created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id)
    values (pg_temp.k(p || '/p'), pg_temp.k('CA'), 'egreso_personal', 20000, 'Propinas turno ' || pg_temp.dia(p) || ' Noche', 'Propinas por turno', 'Efectivo', 'Registradora', p_estado, 'p325z') $f$;
create function pg_temp.sella(p_dia date, p_tipo text default 'completo') returns void language sql as $f$ insert into public.cash_cierres_dia (session_date, tipo, manager, location_id) values (p_dia, p_tipo, 'Ficticio', 'p325z') $f$;

-- ── C · cerrar, como el cajero y con la app de siempre ──
select pg_temp.r('C01 el cajero abre, carga y cierra; quedan puesto y puntos de cada uno', x = '1111·11111' and (pg_temp.ses('c1')).status::text = 'closed' and pg_temp.foto('c1') = 'A:salonero:10:cierre B:barman:5:cierre K:cocina:5:cierre', x || ' ' || pg_temp.foto('c1')) from pg_temp.turno('c1') x;
select pg_temp.r('C01b el encargado y el dueño también', pg_temp.turno('c1m', 'MA') = '1111·11111' and pg_temp.turno('c1o', 'OW') = '1111·11111' and pg_temp.foto('c1m') = pg_temp.foto('c1') and pg_temp.foto('c1o') = pg_temp.foto('c1'));
select pg_temp.r('C02 el mismo cierre otra vez (respuesta perdida): pasa sin cambiar nada', pg_temp.cierra('c1', 'CA', 'A:80:40000 K:40:20000 B:40:20000', 80000) = '11111' and pg_temp.foto('c1') like 'A:salonero%');
select pg_temp.r('C03 otro aparato que cierra lo ya cerrado con otros números: no', pg_temp.cierra('c1', 'C2', 'A:80:39000 K:40:20000', 79000) = 'PC011PC011' || '1PC011', pg_temp.cierra('c1', 'C2', 'A:80:39000 K:40:20000', 79000));
select pg_temp.abre('c4', 'CA', 'A:8:0: R:8:0:barman K:8:0:', 80000, 6000), pg_temp.cierra('c4', 'CA', 'A:80:40000 R:40:26000 K:40:20000', 86000);
select pg_temp.r('C04 con barra y cobertura: R barman', x = 'A:salonero:10:cierre K:cocina:5:cierre R:barman:5:cierre', x) from pg_temp.foto('c4') x;
-- la pantalla repartió con otro puesto que el de la ficha
select pg_temp.abre('c5', 'CA', 'A:8:0: B:8:0: K:8:0:', 80000, 6000), pg_temp.cierra('c5', 'CA', 'A:80:40000 B:40:20000 K:40:26000', 86000);
select pg_temp.r('C05 lo cobrado de barra desmiente la ficha: sin puesto, y cierra', x = 'A:salonero:10:cierre B:?:?:? K:?:?:?' and (pg_temp.ses('c5')).status::text = 'closed', x) from pg_temp.foto('c5') x;
select pg_temp.abre('c6', 'CA', 'A:8:0: K:8:0:', 60000, 0, '-1 hour'), pg_temp.cierra('c6', 'CA', 'A:80:40000 K:40:20000', 60000);
select pg_temp.r('C06 a K le tocaron la ficha con el turno abierto y Barman vale lo mismo: puntos sí, puesto no', x = 'A:salonero:10:cierre K:?:5:?', x) from pg_temp.foto('c6') x;
select pg_temp.abre('c7', 'CA', 'A:6:0: K:8:0:', 60000), pg_temp.cierra('c7', 'CA', 'A:80:40000 K:40:20000', 60000);
select pg_temp.r('C07 las horas guardadas no dan los puntos (falta subir la cola): esa fila sin dato, y cierra', x = 'A:?:?:? K:cocina:5:cierre' and (pg_temp.ses('c7')).status::text = 'closed', x) from pg_temp.foto('c7') x;
select pg_temp.abre('c8', 'CA', 'A:8:0: K:8:0:', 60000);
do $c8$ declare v text; begin
  alter table public.role_tip_points rename to role_tip_points_x;
  v := pg_temp.cierra('c8', 'CA', 'A:80:40000 K:40:20000', 60000);
  alter table public.role_tip_points_x rename to role_tip_points;
  perform pg_temp.r('C08 si no se puede leer el puesto, el turno cierra igual', v = '1111' and (pg_temp.ses('c8')).status::text = 'closed' and pg_temp.foto('c8') = 'A:?:?:? K:?:?:?', v || pg_temp.foto('c8'));
end $c8$;
select pg_temp.r('C09 el cajero no puede dejar puesto un puesto a mano: al cerrar manda la base', pg_temp.abre('c9', 'CA', 'A:8:0: K:8:0:', 60000) is not null
  and pg_temp.cambia('c9', 'K', 'CA', $$rol_cierre = 'barman', rol_cierre_origen = 'cierre', pts_rol_cierre = 9$$) = '1' and pg_temp.cierra('c9', 'CA', 'A:80:40000 K:40:20000', 60000) = '1111' and pg_temp.foto('c9') like '%K:cocina:5:cierre', pg_temp.foto('c9'));

-- ── A · el turno abierto, igual que siempre ──
select pg_temp.abre('a1', 'CA', 'A:8:20000: K:8:0:', 60000);
select pg_temp.r('A01 cajero: cambia horas, cubre, marca, desmarca, pozo, nota', pg_temp.cambia('a1', 'A', 'CA', 'hours_worked = 6') = '1' and pg_temp.cambia('a1', 'K', 'C2', $$covered_role = 'barman'$$) = '1' and pg_temp.sube('a1', 'R', 'CA', 5, 0) = '1' and pg_temp.sube('a1', 'R', 'CA', 6, 0) = '1'
  and pg_temp.api('CA', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k('a1'), pg_temp.k('R'))) = '1'
  and pg_temp.api('CA', format('update public.tip_sessions set pool_efectivo_crc = 1, notes = ''x'' where id = %L', pg_temp.k('a1'))) = '1');
select pg_temp.r('A02 cajero: descartar el turno abierto se lleva a su gente', pg_temp.api('CA', format('delete from public.tip_sessions where id = %L', pg_temp.k('a1'))) = '1');
select pg_temp.r('A02b (leído después) no queda nadie, ni registro: eso es solo de los cerrados', not exists (select 1 from public.tip_entries where session_id = pg_temp.k('a1')) and not exists (select 1 from public.propina_turnos_eliminados));
select pg_temp.r('A03 el contador y el salonero siguen sin escribir', pg_temp.abre('a3', 'CA', 'A:8:0:') = '11' and pg_temp.cambia('a3', 'A', 'CO', 'hours_worked = 6') = '0' and pg_temp.cambia('a3', 'A', 'SA', 'hours_worked = 6') = '0' and pg_temp.sube('a3', 'K', 'SA', 6, 0) = '42501');

-- ── G · el turno cerrado, por la API ──
select pg_temp.turno('g1'), pg_temp.abre('g2', 'CA', 'R:8:0:');
create temp table _g325 on commit drop as select to_jsonb(s) as s, (select jsonb_agg(to_jsonb(e) order by e.id) from public.tip_entries e where e.session_id = s.id) as e from public.tip_sessions s where id = pg_temp.k('g1');
create function pg_temp.intentos(p_quien text) returns text language sql as $f$
  select string_agg(pg_temp.api(p_quien, replace(replace(replace(q, '@S', quote_literal(pg_temp.k('g1'))), '@O', quote_literal(pg_temp.k('g2'))), '@R', quote_literal(pg_temp.k('R')))), ',') from unnest(array[
    'update public.tip_entries set hours_worked = 7 where session_id = @S', 'update public.tip_entries set payout_crc = 1 where session_id = @S', $$update public.tip_entries set covered_role = 'runner' where session_id = @S$$,
    $$update public.tip_entries set rol_cierre = 'runner' where session_id = @S$$, 'update public.tip_entries set session_id = @O where session_id = @S', 'update public.tip_entries set session_id = @S where session_id = @O',
    'insert into public.tip_entries (session_id, employee_id, hours_worked) values (@S, @R, 4)', 'delete from public.tip_entries where session_id = @S',
    'update public.tip_sessions set pool_total_crc = 1 where id = @S', $$update public.tip_sessions set status = 'open', closed_by = null where id = @S$$, 'update public.tip_sessions set session_date = session_date + 1 where id = @S',
    'delete from public.tip_sessions where id = @S']) q $f$;
create function pg_temp.g_igual() returns boolean language sql set work_mem = '4MB' as $f$ select (select s from _g325) = to_jsonb(pg_temp.ses('g1')) and (select e from _g325) = (select jsonb_agg(to_jsonb(e) order by e.id) from public.tip_entries e where e.session_id = pg_temp.k('g1')) $f$;
select pg_temp.r('G01 ' || q || ': las doce maneras de tocar un turno cerrado dan error, y nada cambia', x = array_to_string(array_fill('PC011'::text, array[12]), ',') and pg_temp.g_igual(), x) from unnest(array['CA', 'C2', 'MA', 'OW']) q, lateral pg_temp.intentos(q) x;
select pg_temp.r('G02 contador, salonero, inactivo y anon: nada', pg_temp.g_igual() and (select bool_and(x !~ '(^|,)[1-9]\d?(,|$)') from unnest(array['CO', 'SA', 'IN', 'anon']) q, lateral pg_temp.intentos(q) x));
select pg_temp.r('G03 un turno no se crea cerrado', pg_temp.api('CA', format('insert into public.tip_sessions (session_date, opened_by, status, location_id) values (''2027-12-01'', %L, ''closed'', ''p325z'')', pg_temp.k('CA'))) = 'PC011');
select pg_temp.r('G04 el mensaje dice qué hacer', (pg_temp.como('CA', format('with q as (delete from public.tip_sessions where id = %L returning 1) select to_jsonb(count(*)) from q', pg_temp.k('g1'))))->>'error' like '%con un motivo%');

-- ── Q · la cola de un aparato viejo que sube después de cerrar ──
create function pg_temp.con_cola(p text, p_quien text default 'CA') returns text language sql as $f$   -- la base tiene a A con 6 h y sin propina; la pantalla repartió con 8 h y 20.000
  select pg_temp.abre(p, p_quien, 'A:6:0: K:8:0: R:4:0:', 40000) || '·' || pg_temp.cierra(p, p_quien, 'A:80:40000 K:40:20000', 60000) $f$;
select pg_temp.con_cola('q1');
select pg_temp.r('Q01 lo que faltaba de ese cierre entra', pg_temp.sube('q1', 'A', 'CA', 8, 20000) = '1' and (pg_temp.fila('q1', 'A')).hours_worked = 8 and (pg_temp.fila('q1', 'A')).tip_amount_crc = 20000 and (pg_temp.fila('q1', 'A')).payout_crc = 40000);
select pg_temp.r('Q02 ya cuadra: ni un cambio más', pg_temp.sube('q1', 'A', 'CA', 8, 21000) = 'PC011' and pg_temp.sube('q1', 'A', 'CA', 7, 20000) = 'PC011' and pg_temp.sube('q1', 'A', 'CA', 8, 20000) = '1');
select pg_temp.r('Q03 quien se desmarcó antes de cerrar (sin reparto) sale; quien cobró, no', pg_temp.api('CA', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k('q1'), pg_temp.k('R'))) = '1'
  and pg_temp.api('CA', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k('q1'), pg_temp.k('K'))) = 'PC011');
select pg_temp.con_cola('q4');
select pg_temp.r('Q04 otra persona no completa ese cierre, y lo que no lo completa tampoco entra', pg_temp.sube('q4', 'A', 'C2', 8, 20000) = 'PC011' and pg_temp.sube('q4', 'A', 'CA', 7, 20000) = 'PC011' and pg_temp.sube('q4', 'A', 'CA', 8, 50000) = 'PC011'
  and pg_temp.cambia('q4', 'A', 'CA', 'hours_worked = 8, tip_amount_crc = 20000, payout_crc = 41000') = 'PC011' and pg_temp.api('C2', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k('q4'), pg_temp.k('R'))) = 'PC011');
select pg_temp.paga('q4');
select pg_temp.r('Q05 ya pagado: tampoco', pg_temp.sube('q4', 'A', 'CA', 8, 20000) = 'PC011' and pg_temp.api('CA', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k('q4'), pg_temp.k('R'))) = 'PC011');
select pg_temp.r('Q06 con el turno cuadrado, cambiar a K de Cocina a Barman (valen lo mismo) no pasa', pg_temp.turno('q6') is not null and pg_temp.sube('q6', 'K', 'CA', 8, 0, 'barman') = 'PC011');
select pg_temp.r('Q07 una persona nueva en un turno cerrado no entra por la cola', pg_temp.con_cola('q7') is not null and pg_temp.sube('q7', 'C', 'CA', 8, 20000) = 'PC011');

-- la ventana no cambia lo que paga Caja: `caja` = lo electrónico del turno
create function pg_temp.caja(p text) returns numeric language sql set work_mem = '4MB' as $f$ select (public._propina_correccion_estado(pg_temp.k(p))->>'electronico')::numeric $f$;
create function pg_temp.puntos(p_rol text, p_v numeric) returns boolean language plpgsql as $f$ begin update public.role_tip_points set points = p_v where role::text = p_rol; return true; end $f$;
create function pg_temp.ficha(p_e text, p_rol text) returns boolean language plpgsql as $f$ begin update public.employees set role = p_rol::public.user_role where id = pg_temp.k(p_e); return true; end $f$;
select pg_temp.r('Q08 cambian los puntos de Barman: el cajero no le carga plata ni horas a B', pg_temp.turno('q8') is not null and pg_temp.puntos('barman', 6) and pg_temp.sube('q8', 'B', 'CA', 6.67, 500000) = 'PC011' and pg_temp.sube('q8', 'B', 'CA', 8, 500000) = 'PC011'
  and pg_temp.sube('q8', 'B', 'CA', 6.67, 0) = 'PC011' and pg_temp.puntos('barman', 5) and pg_temp.caja('q8') = 20000);
select pg_temp.r('Q09 cambian la ficha de B o de A: tampoco', pg_temp.turno('q9') is not null and pg_temp.ficha('B', 'salonero') and pg_temp.sube('q9', 'B', 'CA', 8, 500000) = 'PC011' and pg_temp.sube('q9', 'B', 'CA', 4, 500000) = 'PC011' and pg_temp.ficha('B', 'barman')
  and pg_temp.ficha('A', 'barman') and pg_temp.sube('q9', 'A', 'CA', 8, 500000) = 'PC011' and pg_temp.sube('q9', 'A', 'CA', 8, 0) = 'PC011' and pg_temp.ficha('A', 'salonero') and pg_temp.caja('q9') = 20000);
create function pg_temp.b_corta(p text) returns text language sql as $f$ select pg_temp.abre(p, 'CA', 'A:8:0: B:6:0:', 60000) || pg_temp.cierra(p, 'CA', 'A:80:40000 B:40:20000', 60000) $f$;   -- B: 6 h guardadas, repartido con 8
select pg_temp.r('Q10 las horas de B no dan sus puntos: entran las 8, sin plata propia', pg_temp.b_corta('q10') is not null and pg_temp.sube('q10', 'B', 'CA', 8, 300000) = 'PC011' and pg_temp.sube('q10', 'B', 'CA', 8, 0) = '1' and pg_temp.caja('q10') = 0);
create function pg_temp.falta_plata(p text) returns text language sql as $f$   -- a A le falta subir 20.000; todas las filas dan sus puntos
  select pg_temp.abre(p, 'CA', 'A:8:0: B:8:0:', 40000) || pg_temp.cierra(p, 'CA', 'A:80:40000 B:40:20000', 60000) $f$;
select pg_temp.r('Q11 falta la propina de A y mientras tanto cambian los puntos de Salonero: entra igual, y Caja queda en lo repartido', pg_temp.falta_plata('q11') is not null and pg_temp.puntos('salonero', 12) and pg_temp.sube('q11', 'A', 'CA', 8, 20000) = '1' and pg_temp.puntos('salonero', 10) and pg_temp.caja('q11') = 20000);
select pg_temp.r('Q12 esa propina no se le carga a alguien de barra, ni pasa de lo repartido', pg_temp.falta_plata('q12') is not null and pg_temp.sube('q12', 'B', 'CA', 8, 20000) = 'PC011' and pg_temp.sube('q12', 'A', 'CA', 8, 41000) = 'PC011' and pg_temp.caja('q12') = 0);
create function pg_temp.sin_pago_a(p text) returns text language sql as $f$   -- cerró sin guardarle el reparto a A, que tenía propina
  select pg_temp.abre(p, 'CA', 'A:8:20000: K:8:0:', 40000) || pg_temp.cierra(p, 'CA', 'K:40:20000', 60000) || pg_temp.api('CA', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k(p), pg_temp.k('A'))) $f$;
select pg_temp.r('Q13 sacar a alguien no le baja a Caja lo que se repartió', pg_temp.sin_pago_a('q13') like '%PC011' and pg_temp.caja('q13') = 20000);

-- al azar: cierres con una o dos personas a medio subir. Lo que falta entra; después, escrituras cualquiera (con los puntos y las fichas cambiados o no):
-- lo electrónico nunca se aleja de lo repartido, y lo repartido no cambia
create function pg_temp.azar(p_n int) returns text language plpgsql as $f$
declare i int; j int; p text; x record; v_d numeric; v_a numeric; v_md5 text; v_r text; entro int := 0; no_entro int := 0; lejos int := 0; toco int := 0; pasaron int := 0; v_puso boolean; v_total numeric; v_ef numeric; v_pts numeric; v_barra numeric;
begin
  perform setseed(0.325);
  for i in 1..p_n loop
    p := 'az' || i; v_ef := 40000 + floor(random() * 9) * 5000; v_barra := case when random() < 0.4 then 6000 else 0 end;
    create temp table _az on commit drop as select e, pts, (array[4, 5, 6.5, 8])[1 + floor(random() * 4)::int]::numeric as h, case when sala and random() < 0.6 then 1000 * floor(1 + random() * 30)::numeric else 0 end as crc, false as falta, barra
      from (values ('A', 10, true, false), ('C', 10, true, false), ('K', 5, false, false), ('B', 5, false, true), ('R', 3, true, false)) q(e, pts, sala, barra);
    update _az set falta = true where e in (select e from _az order by random() limit 1 + (random() < 0.4)::int);
    v_puso := random() < 0.5;   -- ¿lo que falta es solo la propina, o también las horas?
    select v_ef + sum(crc), sum(h * pts) into v_total, v_pts from _az;
    perform pg_temp.abre(p, 'CA', (select string_agg(e || ':' || case when falta and v_puso then 3 else h end || ':' || case when falta then 0 else crc end || ':', ' ') from _az), v_ef, v_barra),
            pg_temp.cierra(p, 'CA', (select string_agg(e || ':' || h * pts || ':' || round(h * pts * v_total / v_pts + case when barra then v_barra else 0 end), ' ') from _az), v_total + v_barra);
    for x in select * from _az where falta order by random() loop
      if pg_temp.sube(p, x.e, 'CA', x.h, x.crc) = '1' then entro := entro + 1; else no_entro := no_entro + 1; end if; end loop;
    v_d := abs(pg_temp.caja(p) - (v_total - v_ef + v_barra)); if v_d > 0 then lejos := lejos + 1000; end if;
    -- y ahora, un turno a medias con cualquiera escribiendo cualquier cosa
    p := 'ay' || i;
    perform pg_temp.abre(p, 'CA', (select string_agg(e || ':' || case when falta and v_puso then 3 else h end || ':' || case when falta then 0 else crc end || ':', ' ') from _az), v_ef, v_barra),
            pg_temp.cierra(p, 'CA', (select string_agg(e || ':' || h * pts || ':' || round(h * pts * v_total / v_pts + case when barra then v_barra else 0 end), ' ') from _az), v_total + v_barra);
    select md5(string_agg(employee_id || ':' || points || ':' || payout_crc, ',' order by employee_id)) into v_md5 from public.tip_entries where session_id = pg_temp.k(p);
    if random() < 0.5 then update public.role_tip_points set points = 1 + floor(random() * 11) where role::text = (array['salonero', 'barman', 'cocina', 'runner'])[1 + floor(random() * 4)::int]; end if;
    if random() < 0.5 then update public.employees set role = (array['salonero', 'barman', 'cocina', 'runner'])[1 + floor(random() * 4)::int]::public.user_role where id = pg_temp.k((array['A', 'C', 'K', 'B', 'R'])[1 + floor(random() * 5)::int]); end if;
    for j in 1..6 loop
      v_a := abs(pg_temp.caja(p) - (v_total - v_ef + v_barra));
      select * into x from _az order by random() limit 1;
      v_r := pg_temp.sube(p, x.e, 'CA', case when random() < 0.6 then x.h else 1 + floor(random() * 9)::numeric end, case when random() < 0.4 then x.crc else 1000 * floor(random() * 40)::numeric end, (array[null, null, 'barman', 'cocina', 'runner'])[1 + floor(random() * 5)::int]);
      if v_r = '1' then pasaron := pasaron + 1; end if;
      if abs(pg_temp.caja(p) - (v_total - v_ef + v_barra)) > greatest(v_a, 1) then lejos := lejos + 1; end if;
    end loop;
    if v_md5 is distinct from (select md5(string_agg(employee_id || ':' || points || ':' || payout_crc, ',' order by employee_id)) from public.tip_entries where session_id = pg_temp.k(p)) then toco := toco + 1; end if;
    update public.role_tip_points r set points = q.v from (values ('salonero', 10), ('barman', 5), ('cocina', 5), ('runner', 3)) q(k, v) where r.role::text = q.k;
    update public.employees m set role = q.v::public.user_role from (values ('A', 'salonero'), ('C', 'salonero'), ('K', 'cocina'), ('B', 'barman'), ('R', 'runner')) q(k, v) where m.id = pg_temp.k(q.k);
    drop table _az;
  end loop;
  return format('faltaba y entró %s, no entró %s · escrituras cualquiera que pasaron %s de %s · se alejaron %s · tocaron lo repartido %s', entro, no_entro, pasaron, p_n * 6, lejos, toco);
end $f$;
select pg_temp.r('Q14 al azar: todo lo que faltaba entra, y nada aleja lo que paga Caja de lo repartido', x like '%, no entró 0 · %' and x like '%se alejaron 0 · tocaron lo repartido 0', x) from pg_temp.azar(80) x;

-- ── L · por local ──
create function pg_temp.ve(p_quien text, p text) returns text language sql as $f$ select pg_temp.como(p_quien, format('select to_jsonb(count(*)) from public.tip_entries where session_id = %L', pg_temp.k(p))) #>> '{}' $f$;
select pg_temp.r('L01 leen: dueño, contador, encargado y cajero del local, 3; los del otro local, 0; A, solo la suya', x = '3,3,3,3,0,0,1,0', x)
  from (select string_agg(pg_temp.ve(q, 'g1'), ',' order by o) x from unnest(array['OW', 'CO', 'MA', 'CA', 'MB', 'CB', 'SA', 'IN']) with ordinality u(q, o)) z;
select pg_temp.r('L02 el cajero del otro local no escribe en un turno abierto de acá', pg_temp.cambia('g2', 'R', 'CB', 'hours_worked = 1') = '0' and pg_temp.sube('g2', 'K', 'CB', 5, 0) = '42501' and (pg_temp.fila('g2', 'R')).hours_worked = 8
  and pg_temp.api('CB', format('delete from public.tip_entries where session_id = %L', pg_temp.k('g2'))) = '0');

-- ── K · corregir con el puesto de ese turno ──
create function pg_temp.previa(p_quien text, p text) returns jsonb language sql as $f$ select pg_temp.como(p_quien, format('select public.propina_correccion_previa(%L)', pg_temp.k(p))) $f$;
create function pg_temp.pj(p text, p_h numeric, p_crc numeric, p_pts numeric, p_pago numeric, p_mas text default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('employee_id', pg_temp.k(p), 'hours_worked', p_h, 'tip_amount_crc', p_crc, 'tip_amount_usd', 0, 'covered_role', null, 'points', p_pts, 'payout_crc', p_pago) || p_mas::jsonb $f$;
create function pg_temp.corr(p text, p_id text, p_per jsonb, p_ef numeric, p_barra numeric, p_total numeric, p_quitar uuid[] default null) returns jsonb language sql as $f$
  select pg_temp.como('MA', format('select public.propina_turno_corregir(%L, %L, %L, %L::jsonb, %L::uuid[], %L::jsonb, ''motivo'')', pg_temp.k(p || p_id), pg_temp.k(p), pg_temp.previa('MA', p)->>'huella', p_per, p_quitar,
    jsonb_build_object('pool_efectivo_crc', p_ef, 'pool_efectivo_usd', 0, 'pool_barra_crc', 0, 'pool_barra_electronico_crc', p_barra, 'pool_total_crc', p_total))) $f$;
-- v7: I (salonero ese día, hoy barman) tenía 40.000 propios. K pasa de 8 a 16 horas: 90.000 / 160 = 562,5
create function pg_temp.k7(p_mas text default '{}', p_pts numeric default 80) returns jsonb language sql as $f$ select pg_temp.corr('v7', 'a', jsonb_build_array(pg_temp.pj('I', 8, 40000, p_pts, 45000, p_mas), pg_temp.pj('K', 16, 0, 80, 45000)), 50000, 0, 90000) $f$;
select pg_temp.r('K00 la previa trae el puesto guardado', pg_temp.previa('MA', 'v7')->'entradas' @> jsonb_build_array(jsonb_build_object('employee_id', pg_temp.k('I'), 'rol_cierre', 'salonero', 'rol_cierre_origen', 'deducido', 'pts_rol_cierre', 10)));
select pg_temp.r('K01 con los puntos de hoy (5): no', pg_temp.err(pg_temp.k7('{}', 40)) = 'PC012');
select pg_temp.r('K02 con un puesto que no es el guardado: no, y dice de quién', (pg_temp.k7('{"rol": "barman"}'))->>'error' like 'PC012:%I Ficticio%');
select pg_temp.r('K03 pasó de salón a barra con propina propia: se corrige', pg_temp.err(x) = 'ACEPTÓ' and (pg_temp.ses('v7')).pool_total_crc = 90000 and (pg_temp.fila('v7', 'K')).payout_crc = 45000, x::text) from pg_temp.k7('{"rol": "salonero"}') x;
select pg_temp.r('K04 lo guardado sigue, y lo que no constaba (K) sigue sin puesto', x = 'I:salonero:10:deducido K:?:5:?', x) from pg_temp.foto('v7') x;
select pg_temp.r('K05 el rastro dice con qué puesto se repartió, conste o no', (select despues->'puestos' = jsonb_build_object(pg_temp.k('I'), 'salonero', pg_temp.k('K'), 'cocina') from public.propina_correcciones where id = pg_temp.k('v7a')));
-- v2 (sin barra: B y K sin puesto) + 8.000 de barra: alguien tiene que decir quién estaba en barra. Hoy B es barman; ese día era K.
create function pg_temp.k2(p text, p_dicho text) returns jsonb language sql as $f$ select pg_temp.corr('v2', p, jsonb_build_array(pg_temp.pj('A', 8, 0, 80, 40000, '{"rol": "salonero"}'), pg_temp.pj('K', 8, 0, 40, 28000, p_dicho),
  pg_temp.pj('B', 8, 0, 40, 20000, '{"rol": "cocina", "rol_confirmado": true}'), pg_temp.pj('R', 8, 0, 24, 12000)), 92000, 8000, 100000) $f$;
select pg_temp.r('K06 el puesto que confirma quien corrige queda guardado', pg_temp.err(pg_temp.k2('a', '{"rol": "barman", "rol_confirmado": true}')) = 'ACEPTÓ');
select pg_temp.r('K06b (leído después de guardar)', x = 'A:salonero:10:deducido B:cocina:5:correccion K:barman:5:correccion R:?:3:?', x) from pg_temp.foto('v2') x;
select pg_temp.r('K07 y desde ahí ya no se puede decir otro', pg_temp.err(pg_temp.k2('b', '{"rol": "cocina", "rol_confirmado": true}')) = 'PC012');
-- v3: R cubrió barra (barman). Se le quita la cobertura: su puesto propio de ese día no consta
create function pg_temp.k3(p text, p_pts numeric, p_pago numeric, p_mas text) returns jsonb language sql as $f$ select pg_temp.corr('v3', p, jsonb_build_array(pg_temp.pj('A', 8, 0, 80, 60000 - p_pago), pg_temp.pj('R', 8, 0, p_pts, p_pago, p_mas)), 60000, 0, 60000) $f$;
select pg_temp.r('K08 sin cobertura no conserva los puntos de la cobertura', pg_temp.err(pg_temp.k3('a', 40, 20000, '{}')) = 'PC012');
select pg_temp.r('K09 sin cobertura y sin confirmar: se guarda, y el puesto queda sin dato', pg_temp.err(pg_temp.k3('b', 24, 13846, '{"rol": "runner"}')) = 'ACEPTÓ');
select pg_temp.r('K09b (leído después)', x = 'A:salonero:10:deducido R:?:3:?', x) from pg_temp.foto('v3') x;
select pg_temp.r('K10 cubrir Barback, que nadie tuvo: entra con los de hoy (4) y queda guardado', pg_temp.err(pg_temp.k3('c', 32, 17143, '{"covered_role": "barback"}')) = 'ACEPTÓ');
select pg_temp.r('K10b (leído después)', x = 'A:salonero:10:deducido R:barback:4:correccion', x) from pg_temp.foto('v3') x;
-- v1: cambiaron los puntos de hoy de Barback (4 → 6); C entra cubriendo Barback, que E tuvo ese turno con 4
update public.role_tip_points set points = 6 where role = 'barback';
create function pg_temp.k1(p text, p_pts numeric) returns jsonb language sql as $f$ select pg_temp.corr('v1', p, jsonb_build_array(pg_temp.pj('A', 8, 20000, 80, 40000), pg_temp.pj('E', 8, 0, 32, 20000), pg_temp.pj('B', 8, 0, 40, 24000), pg_temp.pj('C', 8, 0, p_pts, 40000, '{"covered_role": "barback"}')), 96000, 8000, 124000) $f$;
select pg_temp.r('K11 quien pasa a un puesto que otro tuvo ese turno entra con los puntos de ESE turno, no con los de hoy', pg_temp.err(pg_temp.k1('a', 48)) = 'PC012' and pg_temp.err(pg_temp.k1('b', 32)) = 'ACEPTÓ');
update public.role_tip_points set points = 4 where role = 'barback';
-- la pantalla del #691 no manda `rol`
select pg_temp.r('K12 la app anterior (sin «rol») corrige igual un turno viejo y uno cerrado con la 325', pg_temp.err(pg_temp.corr('v8', 'a', jsonb_build_array(pg_temp.pj('A', 8, 25000, 80, 43333), pg_temp.pj('K', 8, 0, 40, 21667)), 40000, 0, 65000)) = 'ACEPTÓ'
  and pg_temp.err(pg_temp.corr('c1', 'a', jsonb_build_array(pg_temp.pj('A', 8, 20000, 80, 40000), pg_temp.pj('K', 8, 0, 40, 20000), pg_temp.pj('B', 8, 0, 40, 20000)), 60000, 0, 80000)) = 'ACEPTÓ' and pg_temp.foto('c1') = 'A:salonero:10:cierre B:barman:5:cierre K:cocina:5:cierre');
select pg_temp.r('K13 agregar a alguien: su puesto de ese día no consta si nadie lo dice', pg_temp.err(pg_temp.corr('c1m', 'a', jsonb_build_array(pg_temp.pj('A', 8, 20000, 80, 34783), pg_temp.pj('K', 8, 0, 40, 17391), pg_temp.pj('B', 8, 0, 40, 17391), pg_temp.pj('R', 8, 0, 24, 10435, '{"rol": "runner"}')), 60000, 0, 80000)) = 'ACEPTÓ');
select pg_temp.r('K13b (leído después)', x like '%R:?:3:?', x) from pg_temp.foto('c1m') x;

-- plata que Caja pagaría y nadie cobraría: B (barman) con 9.000 propios, o barra sin nadie de barra. El pago está pendiente
select pg_temp.turno('n1'), pg_temp.paga('n1', 'pendiente');
create function pg_temp.n(p_id text, p_b numeric, p_barra numeric, p_con_b boolean default true) returns jsonb language sql as $f$
  select pg_temp.corr('n1', p_id, jsonb_build_array(pg_temp.pj('A', 8, 20000, 80, case when p_con_b then 40000 else 53333 end), pg_temp.pj('K', 8, 0, 40, case when p_con_b then 20000 else 26667 end))
    || case when p_con_b then jsonb_build_array(pg_temp.pj('B', 8, p_b, 40, 20000 + p_barra)) else '[]' end, 60000, p_barra, 80000 + p_barra, case when not p_con_b then array[pg_temp.k('B')] end) $f$;
create function pg_temp.pago(p text) returns numeric language sql set work_mem = '4MB' as $f$ select amount_crc from public.cash_movements where id = pg_temp.k(p || '/p') $f$;
select pg_temp.r('K14 propina propia de alguien de barra: no, dice de quién, y el pago sigue igual', (pg_temp.n('a', 9000, 0))->>'error' like '22023:%Barra electrónico%B Ficticio%' and pg_temp.err(pg_temp.n('a2', 1, 0)) = '22023' and pg_temp.pago('n1') = 20000);
select pg_temp.r('K15 barra sin nadie de barra: no, aunque sean 2 colones', (pg_temp.n('b', 0, 2, false))->>'error' like '22023:%nadie estaba en barra%' and pg_temp.err(pg_temp.n('b2', 0, 9000, false)) = '22023' and pg_temp.pago('n1') = 20000);
select pg_temp.r('K16 un reparto al que le faltan 3 colones: no', pg_temp.err(pg_temp.corr('n1', 'c', jsonb_build_array(pg_temp.pj('A', 8, 20000, 80, 39997), pg_temp.pj('K', 8, 0, 40, 20000), pg_temp.pj('B', 8, 0, 40, 20000)), 60000, 0, 80000)) = '22023');
select pg_temp.r('K17 pasada a la barra, sí, y Caja paga lo mismo que se reparte', pg_temp.err(pg_temp.n('d', 0, 9000)) = 'ACEPTÓ' and pg_temp.pago('n1') = 29000);

-- ── E · eliminar ──
create function pg_temp.elim(p text, p_quien text default 'MA', p_motivo text default 'cargado dos veces', p_id text default 'del') returns jsonb language sql as $f$ select pg_temp.como(p_quien, format('select public.propina_turno_eliminar(%L, %L, %L)', pg_temp.k(p || p_id), pg_temp.k(p), p_motivo)) $f$;
create function pg_temp.freno(p text, p_quien text default 'MA') returns text language sql as $f$ select pg_temp.como(p_quien, format('select public.propina_eliminar_previa(%L)', pg_temp.k(p)))->>'freno' $f$;
create function pg_temp.esta(p text) returns boolean language sql set work_mem = '4MB' as $f$ select exists (select 1 from public.tip_sessions where id = pg_temp.k(p)) and exists (select 1 from public.tip_entries where session_id = pg_temp.k(p)) $f$;
-- no lo elimina: mismo motivo en la pantalla y en la base, y el turno sigue
create function pg_temp.frena(p text, p_dice text) returns boolean language sql as $f$ select pg_temp.freno(p) like p_dice and (pg_temp.elim(p))->>'error' = 'PC013:' || pg_temp.freno(p) and pg_temp.esta(p) $f$;
select pg_temp.turno('e' || i) from generate_series(1, 12) i;
select pg_temp.r('E01 cajero, contador, salonero, inactivo, encargado de otro local y anon: no', bool_and(pg_temp.err(pg_temp.elim('e1', q)) = '42501'), string_agg(pg_temp.elim('e1', q)::text, ' ')) from unnest(array['CA', 'CO', 'SA', 'IN', 'MB', 'anon']) q;
select pg_temp.r('E02 sin motivo: no', pg_temp.err(pg_temp.elim('e1', 'MA', '  ')) = 'PC004' and pg_temp.err(pg_temp.elim('e1', 'MA', repeat('x', 501))) = 'PC004' and pg_temp.esta('e1'));
create temp table _e1 on commit drop as select to_jsonb(pg_temp.ses('e1')) s, (select jsonb_agg(to_jsonb(e) order by e.employee_id) from public.tip_entries e where e.session_id = pg_temp.k('e1')) e;
select pg_temp.r('E03 sin pago y con el día sin cerrar: se elimina', pg_temp.freno('e1') is null and pg_temp.elim('e1') = '{"estado": "listo", "repetido": false}');
select pg_temp.r('E04 queda quién, cuándo, por qué y el turno entero', not exists (select 1 from public.tip_sessions where id = pg_temp.k('e1')) and not exists (select 1 from public.tip_entries where session_id = pg_temp.k('e1'))
  and (select x.motivo = 'cargado dos veces' and x.hecho_por = pg_temp.k('MA') and x.hecho_rol = 'manager' and x.hecho_en = now() and x.turno_fecha = pg_temp.dia('e1') and x.location_id = 'p325z' and x.antes->'turno' = (select s from _e1) and x.antes->'entradas' = (select e from _e1)
         from public.propina_turnos_eliminados x where x.tip_session_id = pg_temp.k('e1')));
select pg_temp.r('E05 el mismo pedido otra vez: listo, sin duplicar; otra persona con ese pedido, no', pg_temp.elim('e1') @> '{"repetido": true}' and pg_temp.err(pg_temp.elim('e1', 'OW')) = '42501' and (select count(*) from public.propina_turnos_eliminados) = 1);
select pg_temp.paga('e2'), pg_temp.paga('e3', 'pendiente'), pg_temp.paga('e4', 'rechazado'), pg_temp.sella(pg_temp.dia('e5')), pg_temp.sella(pg_temp.dia('e6'), 'parcial_mediodia');
select pg_temp.r('E06 pagado: no, se corrige', pg_temp.frena('e2', '%ya está pagado en Caja%Editar%'));
select pg_temp.r('E07 pago pendiente: no', pg_temp.frena('e3', '%pendiente en Caja%'));
select pg_temp.r('E08 pago rechazado: sí', pg_temp.err(pg_temp.elim('e4', 'OW')) = 'ACEPTÓ' and not pg_temp.esta('e4'));
select pg_temp.r('E09 la caja de ese día ya cerró: no, aunque no esté pagado', pg_temp.frena('e5', '%ya cerró%'));
select pg_temp.r('E10 solo el mediodía sellado: sí', pg_temp.err(pg_temp.elim('e6')) = 'ACEPTÓ');
-- rehacer un turno: se corrigió con ajuste, después borraron el pago. Eliminarlo perdería lo ya ajustado (Caja volvería a pedir todo)
create function pg_temp.ajustado(p text, p_elige text) returns boolean language plpgsql as $f$ begin
  perform pg_temp.paga(p), pg_temp.sella(pg_temp.dia(p));
  update public.cash_movements set created_at = (pg_temp.dia(p) + time '12:00') at time zone 'America/Costa_Rica' where id = pg_temp.k(p || '/p');
  if pg_temp.err(pg_temp.como('MA', format('select public.propina_turno_corregir(%L, %L, %L, %L::jsonb, null, %L::jsonb, ''motivo'', %L)', pg_temp.k(p || 'aj'), pg_temp.k(p), pg_temp.previa('MA', p)->>'huella',
    jsonb_build_array(pg_temp.pj('A', 8, 25000, 80, 42500), pg_temp.pj('K', 8, 0, 40, 21250), pg_temp.pj('B', 8, 0, 40, 21250)), '{"pool_efectivo_crc": 60000, "pool_efectivo_usd": 0, "pool_barra_crc": 0, "pool_barra_electronico_crc": 0, "pool_total_crc": 85000}', p_elige))) <> 'ACEPTÓ' then return false; end if;
  delete from public.cash_movements where id = pg_temp.k(p || '/p'); delete from public.cash_cierres_dia where session_date = pg_temp.dia(p); return true; end $f$;
select pg_temp.r('E11 con un ajuste ya pagado: no', pg_temp.ajustado('e7', 'efectivo_hoy') and pg_temp.frena('e7', '%ajustes de propina%'), pg_temp.freno('e7'));
select pg_temp.r('E12 con un ajuste pendiente: no', pg_temp.ajustado('e8', 'transferencia') and pg_temp.frena('e8', '%ajustes de propina%'));
select pg_temp.r('E13 con «ya estaba pagado» anotado: no', pg_temp.ajustado('e9', 'ya_pagado') and pg_temp.frena('e9', '%ajustes de propina%'));
update public.cash_movements set status = 'rechazado' where client_op_id = pg_temp.k('e8aj');
select pg_temp.r('E14 el ajuste se rechazó: ya no hay plata que perder', pg_temp.err(pg_temp.elim('e8')) = 'ACEPTÓ' and exists (select 1 from public.propina_correcciones where tip_session_id = pg_temp.k('e8')));
select pg_temp.r('E15 un turno abierto no va por acá', pg_temp.err(pg_temp.elim('g2')) = '22023' and pg_temp.err(pg_temp.elim('nada')) = '42501');
select pg_temp.r('E16 el registro lo leen dueño, contador y encargado del local; nadie lo escribe', x = '4,4,4,0,0,0', x) from (select string_agg(pg_temp.como(q, 'select to_jsonb(count(*)) from public.propina_turnos_eliminados where location_id = ''p325z''') #>> '{}', ',' order by o) x from unnest(array['OW', 'CO', 'MA', 'MB', 'CA', 'SA']) with ordinality u(q, o)) z;
select pg_temp.r('E17 el registro no se edita ni se borra', (select bool_and(not has_table_privilege(r, 'public.propina_turnos_eliminados', a)) from unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update', 'delete', 'truncate']) a) and not has_table_privilege('anon', 'public.propina_turnos_eliminados', 'select'));
create function pg_temp.no_edita() returns boolean language plpgsql as $f$ declare v text := ''; s text; begin
  foreach s in array array['update public.propina_turnos_eliminados set motivo = ''x''', 'delete from public.propina_turnos_eliminados', 'truncate public.propina_turnos_eliminados'] loop
    begin execute s; v := v || 'ACEPTÓ'; exception when others then v := v || sqlstate; end; end loop; return v = '425014250142501'; end $f$;
do $e18$ declare v text := ''; s text; begin
  foreach s in array array['update public.propina_turnos_eliminados set motivo = ''x''', 'delete from public.propina_turnos_eliminados', 'truncate public.propina_turnos_eliminados'] loop
    begin execute s; v := v || 'ACEPTÓ'; exception when others then v := v || sqlstate; end; end loop;
  perform pg_temp.r('E18 ni la base lo edita', v = '425014250142501', v); end $e18$;

-- el pago que llega después de eliminar
create function pg_temp.pagar(p text, p_id text, p_monto numeric default 20000, p_estado text default 'aprobado', p_local text default 'p325z', p_quien text default 'CA') returns text language sql as $f$
  select pg_temp.api(p_quien, format('insert into public.cash_movements (id, client_op_id, created_by, movement_type, amount_crc, description, subcategory, method, caja_origen, status, location_id) values (%1$L, %1$L, %2$L, ''egreso_personal'', %3$s, %4$L, ''Propinas por turno'', ''Efectivo'', ''Registradora'', %5$L, %6$L)',
    pg_temp.k(p_id), pg_temp.k(p_quien), p_monto, 'Propinas turno ' || pg_temp.dia(p) || ' Noche', p_estado, p_local)) $f$;
create function pg_temp.pagos(p text) returns bigint language sql set work_mem = '4MB' as $f$ select count(*) from public.cash_movements where location_id = 'p325z' and status <> 'rechazado' and description = 'Propinas turno ' || pg_temp.dia(p) || ' Noche' $f$;
select pg_temp.r('T01 el turno se eliminó: el pago, pagado o pendiente, no entra', pg_temp.pagar('e1', 't1') = 'PC014' and pg_temp.pagar('e1', 't1b', 20000, 'pendiente') = 'PC014' and pg_temp.pagos('e1') = 0);
select pg_temp.r('T02 un pago rechazado de ese turno no revive', pg_temp.api('MA', format('update public.cash_movements set status = ''aprobado'' where id = %L', pg_temp.k('e4/p'))) = 'PC014' and pg_temp.pagos('e4') = 0);
select pg_temp.r('T03 el de otro turno, y el del mismo día en otro local, entran', pg_temp.pagar('e10', 't3') = '1' and pg_temp.pagar('e1', 't3b', 20000, 'aprobado', 'p325y', 'CB') = '1');
insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, status, opened_by, pool_total_crc, location_id) values (pg_temp.k('re'), pg_temp.dia('e1'), 'PM', 500, 'open', pg_temp.k('MA'), 25000, 'p325z');
insert into public.tip_entries (session_id, employee_id, hours_worked, tip_amount_crc, points, payout_crc) values (pg_temp.k('re'), pg_temp.k('A'), 8, 25000, 80, 25000);
select pg_temp.r('T04 se vuelve a cargar pero sigue abierto: todavía no', pg_temp.pagar('e1', 't4', 25000) = 'PC014');
update public.tip_sessions set status = 'closed' where id = pg_temp.k('re');
select pg_temp.r('T05 vuelto a cargar y cerrado: el atrasado con el monto viejo no; el nuevo sí', pg_temp.pagar('e1', 't1') = 'PC014' and pg_temp.pagar('e1', 't5', 25000) = '1' and pg_temp.pagos('e1') = 1);
select pg_temp.r('T06 la cola lo manda otra vez: 23505, como siempre (para ella, «ya aplicada»)', pg_temp.pagar('e1', 't5', 25000) = '23505' and pg_temp.pagos('e1') = 1);
select pg_temp.r('T07 pagar pendiente y después aprobarlo, sin turnos eliminados: igual que siempre', pg_temp.pagar('e11', 't7', 20000, 'pendiente') = '1' and pg_temp.api('MA', format('update public.cash_movements set status = ''aprobado'' where id = %L', pg_temp.k('t7'))) = '1');

-- ── P · permisos ──
select pg_temp.r('P01 las internas no se abren a la API; las dos públicas, solo a quien entró', (select bool_and(not has_function_privilege(r, p.oid, 'execute')) and count(*) = 24 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.pronamespace = 'public'::regnamespace and p.proname like '\_propina\_%')
  and (select bool_and(has_function_privilege('authenticated', p.oid, 'execute') and not has_function_privilege('anon', p.oid, 'execute')) and count(*) = 3 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('propina_eliminar_previa', 'propina_turno_eliminar', 'propina_turno_corregir')));
select pg_temp.r('P02 search_path fijo', (select bool_and(coalesce(array_to_string(proconfig, ',') like '%search_path=public, pg_temp%', false)) from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^_?propina_(foto|elim|completa|turno|fila)'));

-- ── MUTACIONES: cada arreglo roto hace caer su caso ──
create temp table _m325 (mut text, cae boolean, det text) on commit drop;
create function pg_temp.mutar(p_mut text, p_fn text, p_de text, p_a text, p_caso text) returns void language plpgsql as $f$
declare d text; v boolean; begin
  if p_fn is not null then
    d := pg_get_functiondef(p_fn::regprocedure);
    if (length(d) - length(replace(d, p_de, ''))) / length(p_de) <> 1 then insert into _m325 values (p_mut, false, 'ancla repetida o ausente'); return; end if;
  end if;
  begin   -- primero, sin romper: el caso tiene que dar verdadero
    execute 'select ' || p_caso into v; raise exception 'mut325:%', coalesce(v, false);
  exception when others then if sqlerrm not in ('mut325:t', 'mut325:true') then insert into _m325 values (p_mut, false, 'el caso no da sin romper: ' || sqlerrm); return; end if; end;
  begin
    execute case when p_fn is null then p_de else replace(d, p_de, p_a) end; execute 'select ' || p_caso into v;
    raise exception 'mut325:%', coalesce(v, false);
  exception when others then insert into _m325 values (p_mut, sqlerrm in ('mut325:f', 'mut325:false'), sqlerrm); end;
end $f$;
create function pg_temp.f(p text) returns text language sql as $$ select oid::regprocedure::text from pg_proc where pronamespace = 'public'::regnamespace and proname = p $$;
create function pg_temp.d_foto(p text, p_quien text default 'CA') returns text language sql as $f$ select case when pg_temp.turno(p, p_quien) is not null then pg_temp.foto(p) end $f$;
select pg_temp.mutar('X01 sin la foto al cerrar', null, 'drop trigger trg_tip_sessions_foto_cierre on public.tip_sessions', null, $$pg_temp.turno('x1') is not null and (pg_temp.fila('x1', 'A')).rol_cierre = 'salonero'$$);
select pg_temp.mutar('X02 la foto no mira quién cobró barra', pg_temp.f('_propina_foto_cierre'), '(f.barra <= 0 or (f.pago - f.pt * ((new.pool_total_crc - f.barra) / nullif(f.puntos, 0)) > 0.500001) = (f.rol in (''barman'', ''barback'')))', 'true',
  $$pg_temp.abre('x2', 'CA', 'A:8:0: B:8:0: K:8:0:', 80000, 6000) is not null and pg_temp.cierra('x2', 'CA', 'A:80:40000 B:40:20000 K:40:26000', 86000) is not null and (pg_temp.fila('x2', 'K')).rol_cierre is null$$);
select pg_temp.mutar('X03 la foto no mira si tocaron la ficha', pg_temp.f('_propina_foto_cierre'), 'f.cubre is null and f.tocada', 'false', $$pg_temp.abre('x3', 'CA', 'A:8:0: K:8:0:', 60000, 0, '-1 hour') is not null and pg_temp.cierra('x3', 'CA', 'A:80:40000 K:40:20000', 60000) = '1111' and (pg_temp.ses('x3')).status::text = 'closed' and (pg_temp.fila('x3', 'K')).rol_cierre is null$$);
select pg_temp.mutar('X04 la foto no mira los puntos', pg_temp.f('_propina_foto_cierre'), 'f.calza and ', '', $$pg_temp.abre('x4', 'CA', 'A:6:0: K:8:0:', 60000) is not null and pg_temp.cierra('x4', 'CA', 'A:80:40000 K:40:20000', 60000) is not null and (pg_temp.fila('x4', 'A')).rol_cierre is null$$);
create function pg_temp.sin_puntos(p text) returns boolean language plpgsql as $f$ declare v text; begin
  perform pg_temp.abre(p, 'CA', 'A:8:0: K:8:0:', 60000); alter table public.role_tip_points rename to role_tip_points_x;
  v := pg_temp.cierra(p, 'CA', 'A:80:40000 K:40:20000', 60000); alter table public.role_tip_points_x rename to role_tip_points;
  return v = '1111' and (pg_temp.ses(p)).status::text = 'closed'; end $f$;
select pg_temp.mutar('X05 si no se puede leer el puesto, no cierra', pg_temp.f('_propina_foto_cierre'), 'raise warning', 'raise exception', $$pg_temp.sin_puntos('x5')$$);
select pg_temp.mutar('X06 cualquiera completa el cierre ajeno', pg_temp.f('_propina_completa_cierre'), 't.closed_by is distinct from auth.uid() or ', '', $$pg_temp.con_cola('x6') is not null and pg_temp.sube('x6', 'A', 'C2', 8, 20000) = 'PC011'$$);
create function pg_temp.pagado(p text) returns boolean language plpgsql as $f$ begin perform pg_temp.paga(p); return true; end $f$;
select pg_temp.mutar('X07 la cola entra con el turno pagado', pg_temp.f('_propina_completa_cierre'), ' or public._propina_eliminar_freno(t.id) is not null', '', $$pg_temp.con_cola('x7') is not null and pg_temp.pagado('x7') and pg_temp.sube('x7', 'A', 'CA', 8, 20000) = 'PC011'$$);
select pg_temp.mutar('X08 la cola cambia el pago', pg_temp.f('_propina_completa_cierre'), $$array['hours_worked', 'tip_amount_crc',$$, $$array['payout_crc', 'hours_worked', 'tip_amount_crc',$$, $$pg_temp.con_cola('x8') is not null and pg_temp.cambia('x8', 'A', 'CA', 'hours_worked = 8, tip_amount_crc = 20000, payout_crc = 41000') = 'PC011'$$);
select pg_temp.mutar('X09 la cola le cambia el puesto a una fila que ya cuadraba', pg_temp.f('_propina_completa_cierre'), 'if not v_rota and (n.hours_worked, v_n) is distinct from (o.hours_worked, v_o) then', 'if false then',
  $$pg_temp.abre('x9', 'CA', 'A:8:0: R:8:0:', 40000) is not null and pg_temp.cierra('x9', 'CA', 'A:80:46154 R:24:13846', 60000) is not null and pg_temp.sube('x9', 'R', 'CA', 8, 20000, 'cajero') = 'PC011'$$);
select pg_temp.mutar('X10 la cola aleja el pozo', pg_temp.f('_propina_completa_cierre'), 'v_despues < v_antes)', 'true)', $$pg_temp.con_cola('x10') is not null and pg_temp.sube('x10', 'A', 'CA', 8, 50000) = 'PC011'$$);
select pg_temp.mutar('X11 sin la excepción de la cola, un cierre viejo queda a medias', pg_temp.f('_propina_fila_cerrada_guarda'), 'or public._propina_completa_cierre(t, old, new)', '', $$pg_temp.con_cola('x11') is not null and pg_temp.sube('x11', 'A', 'CA', 8, 20000) = '1'$$);
select pg_temp.mutar('X12 sin guarda en las filas', null, 'drop trigger trg_tip_entries_cerrado_guarda on public.tip_entries', null, $$pg_temp.cambia('g1', 'A', 'CA', 'hours_worked = 7') = 'PC011'$$);
select pg_temp.mutar('X13 sin guarda en el turno', null, 'drop trigger trg_tip_sessions_cerrado_guarda on public.tip_sessions', null, $$pg_temp.api('CA', format('delete from public.tip_sessions where id = %L', pg_temp.k('g1'))) = 'PC011'$$);
select pg_temp.mutar('X14 deja reabrir', pg_temp.f('_propina_turno_cerrado_guarda'), $$old.status::text <> 'closed' or to_jsonb(new)$$, $$old.status::text <> 'closed' or new.status::text = 'open' or to_jsonb(new)$$, $$pg_temp.api('MA', format('update public.tip_sessions set status = ''open'' where id = %L', pg_temp.k('g1'))) = 'PC011'$$);
select pg_temp.mutar('X15 el reintento del mismo cierre da error', pg_temp.f('_propina_turno_cerrado_guarda'), $$or to_jsonb(new) - 'updated_at' = to_jsonb(old) - 'updated_at' then$$, 'then', $$pg_temp.cierra('g1', 'CA', 'A:80:40000', 80000) = '111'$$);
select pg_temp.mutar('X16 pasar a alguien a un turno cerrado', pg_temp.f('_propina_fila_cerrada_guarda'), $$new.session_id = old.session_id or not exists (select 1 from public.tip_sessions s where s.id = new.session_id and s.status::text = 'closed')$$, 'true', $$pg_temp.api('CA', format('update public.tip_entries set session_id = %L where session_id = %L', pg_temp.k('g1'), pg_temp.k('g2'))) = 'PC011'$$);
select pg_temp.mutar('X17 agregar a alguien en un turno cerrado', pg_temp.f('_propina_fila_cerrada_guarda'), 'e.session_id = new.session_id and e.employee_id = new.employee_id', 'true', $$pg_temp.sube('g1', 'R', 'CA', 5, 0) = 'PC011'$$);
select pg_temp.mutar('X18 saca a quien sí cobró', pg_temp.f('_propina_completa_cierre'), 'o.points is null and o.payout_crc is null and ', '', $$pg_temp.api('CA', format('delete from public.tip_entries where session_id = %L and employee_id = %L', pg_temp.k('g1'), pg_temp.k('K'))) = 'PC011'$$);
select pg_temp.mutar('X19 crear un turno ya cerrado', pg_temp.f('_propina_turno_cerrado_guarda'), $$if new.status::text = 'open' then$$, 'if true then', $$pg_temp.api('CA', format('insert into public.tip_sessions (session_date, opened_by, status, location_id) values (''2027-12-01'', %L, ''closed'', ''p325z'')', pg_temp.k('CA'))) = 'PC011'$$);
select pg_temp.mutar('X20 sin el filtro por local', null, 'drop policy tip_entries_por_local on public.tip_entries', null, $$pg_temp.ve('CB', 'g1') = '0'$$);
create function pg_temp.seco(p_quien text, p_sql text) returns text language plpgsql as $f$ begin   -- sin `returning`: solo cuenta lo que cuida la escritura
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_quien), 'role', 'authenticated')::text, true); set local role authenticated; execute p_sql; reset role; return 'ACEPTÓ';
exception when others then reset role; return sqlstate; end $f$;
select pg_temp.mutar('X21 el filtro por local solo al leer', null, 'drop policy tip_entries_por_local on public.tip_entries; create policy tip_entries_por_local on public.tip_entries as restrictive for select to authenticated using (session_id in (select s.id from public.tip_sessions s))', null, $$pg_temp.seco('CB', format('insert into public.tip_entries (session_id, employee_id, hours_worked) values (%L, %L, 5)', pg_temp.k('g2'), pg_temp.k('K'))) = '42501'$$);
create function pg_temp.k7x(p text, p_mas text, p_pts numeric default 80) returns jsonb language sql as $f$ select pg_temp.corr('v7', p, jsonb_build_array(pg_temp.pj('I', 8, 40000, p_pts, 45000, p_mas), pg_temp.pj('K', 16, 0, 80, 45000)), 50000, 0, 90000) $f$;
select pg_temp.mutar('X22 el pozo con el puesto de hoy (como la 318)', pg_temp.f('propina_turno_corregir'), 'case when p.sigue then p.era end, p.rol, p.hoy) as puesto', 'p.hoy) as puesto', $$pg_temp.err(pg_temp.k7x('x22', '{}')) = 'ACEPTÓ'$$);
select pg_temp.mutar('X23 acepta los puntos de hoy', pg_temp.f('propina_turno_corregir'), 'then q.puntos = round(q.horas * q.era_pts, 4)', 'then true', $$pg_temp.err(pg_temp.k7x('x23', '{}', 40)) = 'PC012'$$);
select pg_temp.mutar('X24 acepta otro puesto que el guardado', pg_temp.f('propina_turno_corregir'), '(q.rol is null or q.rol = q.puesto)', 'true', $$pg_temp.err(pg_temp.k7x('x24', '{"rol": "barman"}')) = 'PC012'$$);
select pg_temp.mutar('X25 guarda como cierto lo que nadie confirmó', pg_temp.f('propina_turno_corregir'), 'or q.sigue and q.era is not null or q.dicho then q.puesto end', 'or true then q.puesto end', $$pg_temp.err(pg_temp.k7x('x25', '{}')) = 'ACEPTÓ' and (pg_temp.fila('v7', 'K')).rol_cierre is null$$);
select pg_temp.mutar('X26 no guarda lo confirmado', pg_temp.f('propina_turno_corregir'), 'is not null or q.dicho then q.puesto end', 'is not null then q.puesto end',
  $$pg_temp.corr('v7', 'x26', jsonb_build_array(pg_temp.pj('I', 8, 40000, 80, 45000), pg_temp.pj('K', 16, 0, 80, 45000, '{"rol": "barman", "rol_confirmado": true}')), 50000, 0, 90000) @> '{"estado": "listo"}' and (pg_temp.fila('v7', 'K')).rol_cierre = 'barman'$$);
create function pg_temp.barback6(p text) returns text language plpgsql as $f$ begin update public.role_tip_points set points = 6 where role = 'barback';
  return pg_temp.err(pg_temp.corr('v1', p, jsonb_build_array(pg_temp.pj('A', 8, 20000, 80, 40000), pg_temp.pj('E', 8, 0, 32, 20000), pg_temp.pj('B', 8, 0, 48, 24000, '{"covered_role": "barback"}'), pg_temp.pj('C', 8, 0, 32, 40000, '{"covered_role": "barback"}')), 96000, 8000, 124000)); end $f$;
select pg_temp.mutar('X27 quien se suma a un puesto entra con los puntos de hoy', pg_temp.f('propina_turno_corregir'), 'when exists (select 1 from de_ese d where d.rol = q.puesto) then', 'when false then', $$pg_temp.barback6('x27') = 'PC012'$$);
select pg_temp.mutar('X28 elimina lo pagado', pg_temp.f('_propina_eliminar_freno'), $$elsif v->>'caso' <> 'sin_pago' then$$, 'elsif false then', $$pg_temp.err(pg_temp.elim('e2')) = 'PC013'$$);
select pg_temp.mutar('X29 elimina con el pago pendiente', pg_temp.f('_propina_eliminar_freno'), $$if v->>'caso' = 'pendiente' then$$, 'if false then', $$pg_temp.freno('e3') like '%pendiente en Caja%'$$);
select pg_temp.mutar('X30 elimina con la caja cerrada', pg_temp.f('_propina_eliminar_freno'), $$c.tipo = 'completo'$$, 'false', $$pg_temp.err(pg_temp.elim('e5')) = 'PC013'$$);
select pg_temp.mutar('X31 pierde un ajuste ya pagado', pg_temp.f('_propina_eliminar_freno'), $$(v->>'ajustes')::numeric <> 0 or exists (select 1 from jsonb_array_elements(v->'ajustes_detalle') a where a->>'estado' not in ('anotado', 'borrado', 'rechazado'))$$, 'false', $$pg_temp.err(pg_temp.elim('e7')) = 'PC013' and pg_temp.err(pg_temp.elim('e9')) = 'PC013'$$);
select pg_temp.mutar('X32 elimina sin motivo', pg_temp.f('propina_turno_eliminar'), 'if v_motivo is null or length', 'if length', $$pg_temp.err(pg_temp.elim('e10', 'MA', ' ')) = 'PC004'$$);
select pg_temp.mutar('X33 elimina cualquiera', pg_temp.f('propina_turno_eliminar'), 'perform public._propina_correccion_permiso(p_session);', '', $$pg_temp.err(pg_temp.elim('e11', 'CA')) = '42501' and pg_temp.err(pg_temp.elim('e11', 'MB')) = '42501'$$);
select pg_temp.mutar('X34 la base no frena, solo la pantalla', pg_temp.f('propina_turno_eliminar'), 'if v_freno is not null then', 'if false then', $$pg_temp.err(pg_temp.elim('e2')) = 'PC013'$$);
create function pg_temp.registro(p text) returns jsonb language sql set work_mem = '4MB' as $f$ select antes->'entradas' from public.propina_turnos_eliminados where tip_session_id = pg_temp.k(p) $f$;
select pg_temp.mutar('X35 el registro sin las personas', pg_temp.f('propina_turno_eliminar'), $$jsonb_agg(to_jsonb(e) order by e.employee_id)$$, $$'[]'::jsonb$$, $$pg_temp.err(pg_temp.elim('e12')) = 'ACEPTÓ' and jsonb_array_length(pg_temp.registro('e12')) = 3$$);
select pg_temp.mutar('X36 el pedido repetido no se reconoce', pg_temp.f('propina_turno_eliminar'), 'if found and v_ya', 'if false and v_ya', $$pg_temp.elim('e1') @> '{"repetido": true}'$$);
create function pg_temp.vuelto(p text, p_monto numeric) returns text language plpgsql as $f$ begin
  perform pg_temp.turno(p), pg_temp.elim(p);
  insert into public.tip_sessions (id, session_date, shift_type, exchange_rate, status, opened_by, pool_total_crc, location_id) values (pg_temp.k(p || 're'), pg_temp.dia(p), 'PM', 500, 'closed', pg_temp.k('MA'), 25000, 'p325z');
  insert into public.tip_entries (session_id, employee_id, hours_worked, tip_amount_crc, points, payout_crc) values (pg_temp.k(p || 're'), pg_temp.k('A'), 8, 25000, 80, 25000);
  return pg_temp.pagar(p, p || 'pg', p_monto); end $f$;
select pg_temp.mutar('X37 una fila con sus puntos guardados cuenta como rota', pg_temp.f('_propina_completa_cierre'), 'o.pts_rol_cierre is null and ', '', $$pg_temp.turno('x37') is not null and pg_temp.puntos('cocina', 6) and pg_temp.sube('x37', 'K', 'CA', 8, 0, 'barman') = 'PC011'$$);
select pg_temp.mutar('X38 la plata que falta se le carga a barra', pg_temp.f('_propina_completa_cierre'), $$if v_n in ('barman', 'barback') and$$, 'if false and', $$pg_temp.falta_plata('x38') is not null and pg_temp.sube('x38', 'B', 'CA', 8, 20000) = 'PC011'$$);
select pg_temp.mutar('X40 sacar a alguien le baja el pago a Caja', pg_temp.f('_propina_completa_cierre'), 'abs(v_otros - v_meta) <= greatest(v_antes, 1)', 'true', $$pg_temp.sin_pago_a('x40') like '%PC011'$$);
select pg_temp.mutar('X41 los puntos de hoy y no los guardados frenan lo que faltaba', pg_temp.f('_propina_completa_cierre'), 'coalesce(o.pts_rol_cierre, (select points from public.role_tip_points where role::text = v_n))', '(select points from public.role_tip_points where role::text = v_n)',
  $$pg_temp.falta_plata('x41') is not null and pg_temp.puntos('salonero', 12) and pg_temp.sube('x41', 'A', 'CA', 8, 20000) = '1'$$);
select pg_temp.mutar('X42 acepta propina propia en barra', pg_temp.f('propina_turno_corregir'), $$and (t.crc <> 0 or t.usd <> 0)$$, 'and false', $$pg_temp.err(pg_temp.n('x42', 7000, 9000)) = '22023'$$);
select pg_temp.mutar('X43 acepta barra sin nadie de barra', pg_temp.f('propina_turno_corregir'), $$and not exists (select 1 from jsonb_to_recordset(v_q) as t(rol text) where t.rol in ('barman', 'barback')) then$$, 'and false then', $$pg_temp.err(pg_temp.n('x43', 0, 1, false)) = '22023'$$);
select pg_temp.mutar('X44 el pago atrasado entra', null, 'drop trigger trg_cash_movements_propina_turno_eliminado on public.cash_movements', null, $$pg_temp.pagar('e8', 'x44') = 'PC014'$$);
select pg_temp.mutar('X45 frena también el turno vuelto a cargar', pg_temp.f('_propina_pago_turno_eliminado'), 'if not found then return new; end if;
  if exists (select', 'if not found then return new; end if;
  if false and exists (select', $$pg_temp.vuelto('x45', 25000) = '1'$$);
select pg_temp.mutar('X46 el atrasado entra con el monto viejo', pg_temp.f('_propina_pago_turno_eliminado'), 'new.amount_crc) < 0.02', 'new.amount_crc) < 1e9', $$pg_temp.vuelto('x46', 20000) = 'PC014'$$);
select pg_temp.mutar('X47 el pago rechazado revive', pg_temp.f('_propina_pago_turno_eliminado'), $$and old.status <> 'rechazado' and$$, 'and', $$pg_temp.api('MA', format('update public.cash_movements set status = ''aprobado'' where id = %L', pg_temp.k('e4/p'))) = 'PC014'$$);
insert into _r325 (caso, ok, detalle) select 'MUT ' || mut || ' → cae', cae, det from _m325;

-- ── vuelta atrás ──
-- @@325R@@
select pg_temp.r('R01 las funciones, sus permisos y las políticas quedan como antes', not exists (
  (select f, h, acl from _antes325 except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> '_propina_eliminados_inmutable' except select f, h, acl from _antes325))
  and not exists ((select * from _pol325 except select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public') union all (select tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' except select * from _pol325)));
select pg_temp.r('R02 sin columnas nuevas ni disparadores; el registro con filas queda, sin acceso', not exists (select 1 from information_schema.columns where table_name = 'tip_entries' and column_name ~ 'rol_cierre')
  and not exists (select 1 from pg_trigger where tgname ~ 'cerrado_guarda|foto_cierre|turno_eliminado') and (select count(*) = 4 from public.propina_turnos_eliminados) and not has_table_privilege('authenticated', 'public.propina_turnos_eliminados', 'select'));
select pg_temp.r('R03 las correcciones hechas quedan', (pg_temp.fila('v7', 'K')).payout_crc = 45000);
select pg_temp.r('R04 aun así el registro no se edita ni se borra', pg_temp.no_edita());
-- con el registro puesto, la 325 se vuelve a aplicar
-- @@325B@@
select pg_temp.r('R05 se vuelve a aplicar: conserva el registro, su lectura y su candado, y todo anda', (select count(*) = 4 from public.propina_turnos_eliminados) and pg_temp.como('MA', 'select to_jsonb(count(*)) from public.propina_turnos_eliminados') = '4'
  and pg_temp.pagar('e8', 'r5') = 'PC014' and pg_temp.foto('q11') like 'A:salonero:10:deducido%' and pg_temp.turno('r5t') = '1111·11111' and pg_temp.err(pg_temp.elim('r5t')) = 'ACEPTÓ');

select pg_temp.r('R06 y su candado', pg_temp.no_edita());

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 500) || ']', ''), E'\n') filter (where ok is not true) into v_n, v_m, v_mal from _r325;
  if v_mal is null then raise exception '325-OK % casos (% mutaciones caen) · %', v_n, v_m, (select detalle from _r325 where caso like 'Q14%');
  else raise exception E'325-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
