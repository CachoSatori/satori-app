-- 313_pruebas · pos_mi_competencia con mínimos: si el líder califica y, terminada, ganador / empate / nadie; sin mínimos,
-- la misma respuesta de la 261 byte a byte. STAGING (ledger ≥ 261) en UNA transacción descartada: guarda lo que responde
-- la función VIEJA, aplica la 313, compara, corre las mutaciones, mide P2, vuelve atrás y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/313_pruebas.py (reemplaza los marcadores @@…@@ y imprime el SQL para el conector).
--
-- Todo ficticio. Santa Teresa, 1 y 2-dic-2026. Botella = 18 puntos, shot = 1. Vendido (sin contar la anulada):
--   E1 2 botellas (36 pts, 2 u) · E2 1 botella y 15 shots (33, 16) · E3 4 shots (4, 4) · E4 igual que E2 · E5 nada.
begin;
set local statement_timeout = '110s';
create temp table _r313 (n serial, caso text, ok boolean, det text) on commit drop;
create temp table _k313 (k text primary key, v text) on commit drop;
create function pg_temp.r(p text, p_ok boolean, d text default null) returns void language sql as
  $f$ insert into _r313 (caso, ok, det) values (p, coalesce(p_ok, false), d) $f$;
create function pg_temp.id(i int) returns uuid language sql immutable as $f$ select ('00000000-0000-4000-8313-00000000000' || i)::uuid $f$;
-- La función como la llama la app: con el JWT de la persona. Texto crudo, para comparar byte a byte.
create function pg_temp.mc(p_uid uuid, p_comp text, p_emp uuid default null) returns text language plpgsql as $f$
declare t text;
begin
  perform set_config('request.jwt.claims', case when p_uid is null then '{"role":"anon"}'
    else json_build_object('sub', p_uid, 'role', 'authenticated')::text end, true);
  if p_uid is null then set local role anon; else set local role authenticated; end if;
  t := public.pos_mi_competencia('santa-teresa', p_comp, p_emp)::text;
  reset role; perform set_config('request.jwt.claims', '', true);
  return t;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return 'error ' || sqlstate;
end $f$;

-- ── 1. Personas, ventas y competencias ficticias ───────────────────────────────────────────────────────────────
insert into _k313 select 'OW', (select id::text from public.profiles where is_active and role::text = 'owner' order by id limit 1);
insert into _k313 select 'libres', (select (count(*) = 0)::text from public.pos_login_empleado where login between '981' and '985' and length(login) = 3);
insert into auth.users (id, raw_user_meta_data) select pg_temp.id(i), json_build_object('full_name', 'Ficticio 313 ' || i)::jsonb from generate_series(1, 3) i;
update public.profiles set role = 'salonero', is_active = true where id in (pg_temp.id(1), pg_temp.id(2), pg_temp.id(3));
delete from public.profile_locations where profile_id in (pg_temp.id(1), pg_temp.id(2), pg_temp.id(3));
insert into public.profile_locations (profile_id, location_id) select pg_temp.id(i), 'santa-teresa' from generate_series(1, 3) i;
do $e$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select v from _k313 where k = 'OW'), 'role', 'authenticated')::text, true);
  insert into public.employees (id, full_name, role, location_id, pos_login, profile_id, is_active)
  select pg_temp.id(i), 'Zz313 E' || i, 'salonero', 'santa-teresa', '98' || i, case when i <= 3 then pg_temp.id(i) end, true from generate_series(1, 5) i;
  perform set_config('request.jwt.claims', '', true);
end $e$;
create function pg_temp.venta(p_nro text, p_login text, p_estado text, p_bot int, p_shot int) returns void language sql as $f$
  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, fecha_cierra, estado, canal, salonero_login,
    registrado_por, cajero_login, numero_pedido, con_servicio, pax_articulo, pax, pax_alerta, total_crc)
  values ('santa-teresa', 'Z313-' || p_nro, '2026-12-01 19:00-06', '2026-12-01 21:00-06', p_estado, 'salon', p_login, 'salonero', '222', p_nro, true, 2, 2, 'ok', 1);
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
  select t.id, x.c, x.n, x.q, 1, x.q, 5 from public.pos_ndf_tickets t, (values ('Z1', 'Zz313 Botella', p_bot), ('Z2', 'Zz313 Shot', p_shot)) x(c, n, q)
   where t.numero_factura = 'Z313-' || p_nro and x.q > 0 $f$;
select pg_temp.venta('1', '981', 'C', 2, 0), pg_temp.venta('2', '982', 'C', 1, 15), pg_temp.venta('3', '983', 'C', 0, 4),
       pg_temp.venta('4', '984', 'C', 1, 15), pg_temp.venta('5', '981', 'X', 5, 5);
create function pg_temp.comp(p_id text, p_parts text, p_min jsonb, p_fin text default '2026-12-02', p_ini text default '2026-12-01',
  p_prods jsonb default '[{"name":"ZZ313 BOTELLA","pts":18},{"name":"ZZ313 SHOT","pts":1}]') returns void language sql as $f$
  insert into public.ventas_comps (data) values (jsonb_build_object('id', p_id, 'nombre', p_id, 'tipo', 'semanal', 'inicio', p_ini, 'fin', p_fin,
    'premio', '', 'prods', p_prods, 'parts', (select jsonb_agg('Zz313 E' || x) from regexp_split_to_table(p_parts, '') x)) || p_min) $f$;
select pg_temp.comp('z-sin', '12345', '{}'), pg_temp.comp('z-cero', '12345', '{"minPuntos":0,"minUnidades":""}'),
  pg_temp.comp('z-null', '123', '{"minPuntos":null,"minUnidades":"x"}'), pg_temp.comp('z-sin-curso', '12345', '{}', '2027-12-31'),
  pg_temp.comp('z-curso', '123', '{"minPuntos":30,"minUnidades":3}', '2027-12-31'),
  pg_temp.comp('z-hoy', '123', '{"minPuntos":30,"minUnidades":3}', (now() at time zone 'America/Costa_Rica')::date::text),
  pg_temp.comp('z-gana2', '1235', '{"minPuntos":30,"minUnidades":3}'), pg_temp.comp('z-empate', '1245', '{"minPuntos":30,"minUnidades":3}'),
  pg_temp.comp('z-nadie', '123', '{"minPuntos":37}'), pg_temp.comp('z-justo', '123', '{"minPuntos":36}'),
  pg_temp.comp('z-uds', '123', '{"minUnidades":4}'),
  pg_temp.comp('z-rep', '123', '{"minUnidades":3}', '2026-12-02', '2026-12-01', '[{"name":" zz313 botella ","pts":10},{"name":"ZZ313 BOTELLA","pts":8}]'),
  pg_temp.comp('z-sinlogin', '1239', '{"minPuntos":30,"minUnidades":3}'), pg_temp.comp('z-nadielogin', '59', '{"minPuntos":30}'),
  pg_temp.comp('z-futura', '123', '{"minPuntos":30}', '2099-01-07', '2099-01-01');

-- ── 2. Lo que responde la función de HOY (261), en todas y para cada persona ───────────────────────────────────
create temp table _viejo on commit drop as
  select c.data->>'id' as comp, i, pg_temp.mc(pg_temp.id(i), c.data->>'id') as t
    from public.ventas_comps c, generate_series(1, 3) i where c.data->>'id' like 'z-%';
-- P2: 4 semanas reales con los 5 saloneros y los 11 productos (familia de bebidas) que más se vendieron.
insert into public.ventas_comps (data) select jsonb_build_object('id', 'p2', 'inicio', current_date - 28, 'fin', current_date - 1,
  'parts', (select jsonb_agg(n) from (select e.full_name n from public.pos_ndf_tickets t join public.pos_login_empleado v on v.login = btrim(t.salonero_login) and v.location_id = t.local and v.principal
     join public.employees e on e.id = v.employee_id where t.local = 'santa-teresa' and t.fecha_registra > now() - interval '28 days' group by 1 order by count(*) desc limit 5) x),
  'prods', (select jsonb_agg(jsonb_build_object('name', n, 'pts', 2)) from (select upper(btrim(l.nombre)) n from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
     where l.familia = 5 and t.local = 'santa-teresa' and t.fecha_registra > now() - interval '28 days' group by 1 order by count(*) desc limit 11) x));
create function pg_temp.medir() returns text language plpgsql as $f$
declare ow uuid := (select v::uuid from _k313 where k = 'OW'); em uuid; t0 timestamptz; ms numeric[] := '{}'; t text;
begin
  select e.id into em from public.employees e where btrim(e.full_name) = (select btrim(data->'parts'->>0) from public.ventas_comps where data->>'id' = 'p2') order by e.is_active desc limit 1;
  for i in 1..9 loop
    t0 := clock_timestamp(); t := pg_temp.mc(ow, 'p2', em); ms := ms || round(extract(epoch from clock_timestamp() - t0)::numeric * 1000, 1);
  end loop;
  if t !~ '"participa": true' then return 'NO PARTICIPA'; end if;
  return (select format('mediana %s ms, máx %s', percentile_disc(0.5) within group (order by x), max(x)) from unnest(ms) x);
end $f$;
insert into _k313 select 'p2viejo', pg_temp.medir();
create function pg_temp.p2() returns text language sql as $f$ select pg_temp.mc((select v::uuid from _k313 where k = 'OW'), 'p2',
  (select e.id from public.employees e where btrim(e.full_name) = (select btrim(data->'parts'->>0) from public.ventas_comps where data->>'id' = 'p2') order by e.is_active desc limit 1)) $f$;
insert into _k313 select 'p2t', pg_temp.p2();
insert into _k313 select 'acl', (select proacl::text || proconfig::text || prosecdef::text from pg_proc where oid = 'public.pos_mi_competencia(text,text,uuid)'::regprocedure);

-- @@313@@

-- ── 3. Casos ───────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.casos() returns void language plpgsql as $casos$
declare nuevas constant text[] := array['lider_califica', 'resultado', 'ganador_nombre']; j jsonb; mal text;
  ow uuid := (select v::uuid from _k313 where k = 'OW');
begin
  delete from _r313;
  select string_agg(v.comp || i, ',') into mal from _viejo v
   where v.comp in ('z-sin', 'z-cero', 'z-null', 'z-sin-curso', 'z-futura') and pg_temp.mc(pg_temp.id(v.i), v.comp) is distinct from v.t;
  perform pg_temp.r('01 sin mínimos (o en 0, vacío, ilegible) y próxima: idéntica byte a byte', mal is null
    and (select count(*) from _viejo where comp = 'z-sin' and t ~ '"participa": true') = 3, mal);
  select string_agg(v.comp || i, ',') into mal from _viejo v
   where v.comp not in ('z-sin', 'z-cero', 'z-null', 'z-sin-curso', 'z-futura') and (pg_temp.mc(pg_temp.id(v.i), v.comp)::jsonb - nuevas)::text is distinct from v.t;
  perform pg_temp.r('02 con mínimos: lo de siempre no cambia (posición, puntos, líder)', mal is null, mal);
  j := pg_temp.mc(pg_temp.id(2), 'z-curso');
  perform pg_temp.r('03 en curso: el líder (E1, 36 pts y 2 u) no califica; todavía sin resultado', j->'lider_califica' = 'false' and j->>'lider_nombre' = 'Zz313 E1'
    and not j ? 'resultado' and not j ? 'ganador_nombre', j::text);
  j := pg_temp.mc(pg_temp.id(2), 'z-hoy');
  perform pg_temp.r('04 el último día todavía está en curso', j ? 'lider_califica' and not j ? 'resultado', j::text);
  j := pg_temp.mc(pg_temp.id(1), 'z-gana2');
  perform pg_temp.r('05 terminada: gana E2 aunque el primero sea E1; nada más de los otros', j->>'resultado' = 'ganador' and j->>'ganador_nombre' = 'Zz313 E2' and j->'lider_califica' = 'false'
    and (select array_agg(k order by k) from jsonb_object_keys(j) k) = array['de', 'ganador_nombre', 'lider_califica', 'lider_nombre', 'lider_puntos', 'mediana_puntos', 'mis_puntos', 'motivo', 'participa', 'posicion', 'resultado', 'sin_resolver']
    and j::text !~ '(E3|E5|\m33\M|\m16\M)', j::text);
  j := pg_temp.mc(pg_temp.id(1), 'z-empate');
  perform pg_temp.r('06 empate entre los que califican: sin elegir ni nombrar', j->>'resultado' = 'empate' and j->'ganador_nombre' = 'null' and j::text !~ '(E2|E4)', j::text);
  j := pg_temp.mc(pg_temp.id(1), 'z-nadie');
  perform pg_temp.r('07 nadie califica', j->>'resultado' = 'nadie' and j->'ganador_nombre' = 'null' and j->'lider_califica' = 'false', j::text);
  j := pg_temp.mc(pg_temp.id(3), 'z-justo');
  perform pg_temp.r('08 un solo mínimo y justo en él: califica y gana; la anulada no suma', j->>'ganador_nombre' = 'Zz313 E1' and j->'lider_califica' = 'true' and (j->>'lider_puntos')::numeric = 36, j::text);
  j := pg_temp.mc(pg_temp.id(1), 'z-uds');
  perform pg_temp.r('09 solo unidades: un shot cuenta 1, igual que una botella', j->>'ganador_nombre' = 'Zz313 E2' and pg_temp.mc(pg_temp.id(3), 'z-uds')::jsonb->>'mis_puntos' = '4', j::text);
  j := pg_temp.mc(pg_temp.id(1), 'z-rep');
  perform pg_temp.r('10 producto repetido, en minúscula y con espacios: puntos como hoy (36), unidades una vez (2 de 3)', (j->>'mis_puntos')::numeric = 36 and j->>'resultado' = 'nadie', j::text);
  j := pg_temp.mc(pg_temp.id(1), 'z-sinlogin');
  perform pg_temp.r('11 alguien sin login del PoS: no se afirma resultado; el líder sí', j ? 'resultado' and j->'resultado' = 'null' and j->'ganador_nombre' = 'null' and j->'lider_califica' = 'false', j::text);
  j := pg_temp.mc(ow, 'z-nadielogin', pg_temp.id(5));
  perform pg_temp.r('12 líder en cero con alguien sin login: no se sabe', j ? 'lider_califica' and j->'lider_califica' = 'null', j::text);
  perform pg_temp.r('13 quien no participa no recibe nada nuevo; «Ver como» = lo del salonero; otros no; anon no',
    pg_temp.mc(pg_temp.id(3), 'z-empate') = (select t from _viejo where comp = 'z-empate' and i = 3) and pg_temp.mc(pg_temp.id(3), 'z-empate') ~ 'no_participa'
    and pg_temp.mc(ow, 'z-gana2', pg_temp.id(1)) = pg_temp.mc(pg_temp.id(1), 'z-gana2')
    and pg_temp.mc(pg_temp.id(2), 'z-gana2', pg_temp.id(1)) = 'error 42501' and pg_temp.mc(null, 'z-gana2') = 'error 42501');
end $casos$;
select pg_temp.casos();
select pg_temp.r('14 permisos, dueño de permisos y search_path iguales', (select proacl::text || proconfig::text || prosecdef::text from pg_proc
  where oid = 'public.pos_mi_competencia(text,text,uuid)'::regprocedure) = (select v from _k313 where k = 'acl'));
select pg_temp.r('15 datos reales sin mínimos: idéntica', pg_temp.p2() ~ '"participa": true' and pg_temp.p2() = (select v from _k313 where k = 'p2t'));
insert into _k313 select 'p2nuevo', pg_temp.medir();
update public.ventas_comps set data = data || '{"minPuntos":30,"minUnidades":3}' where data->>'id' = 'p2';
insert into _k313 select 'p2min', pg_temp.medir();
insert into _k313 select 'p2n', (select count(*)::text from public.pos_ndf_tickets where local = 'santa-teresa' and estado = 'C' and fecha_registra > now() - interval '28 days');
create temp table _base on commit drop as select * from _r313;

-- @@MUT@@

-- ── 4. Vuelta atrás ────────────────────────────────────────────────────────────────────────────────────────────
-- @@313R@@
insert into _base (n, caso, ok) select 99, '16 vuelta atrás: el cuerpo de la 261 (md5) y las mismas respuestas',
  (select md5(prosrc) from pg_proc where oid = 'public.pos_mi_competencia(text,text,uuid)'::regprocedure) = '9772db3118a48d3d4d1e94891cfa4b7a'
  and not exists (select 1 from _viejo v where pg_temp.mc(pg_temp.id(v.i), v.comp) is distinct from v.t);
do $fin$
declare v_ok int := (select count(*) from _base b where b.ok); tot int := (select count(*) from _base);
begin
  raise exception '313-%: % de 16 · logins libres % · P2 (% facturas en 28 días): antes % · sin mínimos % · con mínimos % · MUT % · fallas: %',
    case when v_ok = 16 and tot = 16 and coalesce(current_setting('t313.mut', true), '') !~ 'NO MUERDE' then 'OK' else 'FALLAN' end, v_ok,
    (select v from _k313 where k = 'libres'), (select v from _k313 where k = 'p2n'), (select v from _k313 where k = 'p2viejo'),
    (select v from _k313 where k = 'p2nuevo'), (select v from _k313 where k = 'p2min'), coalesce(current_setting('t313.mut', true), 'sin correr'),
    (select string_agg(caso || ' → ' || coalesce(left(det, 300), '-'), ' ## ') from _base b where not b.ok);
end $fin$;
rollback;
