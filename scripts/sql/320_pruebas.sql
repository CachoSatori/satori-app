-- 320_pruebas · Ventas: mismas filas, mismo orden y mismos permisos que la 261 y la 263, con menos trabajo.
-- STAGING (ledger ≥ 263) en UNA transacción descartada; nunca prod. Se arma con scripts/sql/320_pruebas.py (imprime el SQL).
-- Antes de aplicar la 320 copia las funciones vigentes como v320_*: la comparación es fila por fila, con su posición,
-- contra esas copias, por rol (JWT simulado). El permiso «una sola vez» se prueba contando llamadas, no con el reloj.
-- Resultado: una fila con «320-OK …» o «320-FALLAN …», los tiempos (P2, antes → después) y las mutaciones. Todo ficticio.
-- OW owner · CO contador · M1 manager de santa-teresa · M2 manager de santa-teresa y p320b · MO manager solo de p320b ·
-- SA salonero · IN owner inactivo · NP sesión sin perfil · AN sin sesión (anon).
begin;
set local track_functions = 'all';
create temp table _r320 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _p320 (n serial, que text, rol text, antes numeric, despues numeric) on commit drop;
create temp table _k320 (k text primary key, id uuid) on commit drop;
create temp table _t320 (k text primary key, ids uuid[]) on commit drop;
grant select on _t320 to anon, authenticated;
insert into _k320 select k, ('00000000-0000-4000-8320-0000000000' || h)::uuid
  from (values ('OW', 'a0'), ('CO', 'a1'), ('M1', 'a2'), ('M2', 'a3'), ('MO', 'a4'), ('SA', 'a5'), ('IN', 'a6'), ('NP', 'a7')) v(k, h);
insert into public.locations (id, name) values ('p320b', 'Local Ficticio 320 B');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 320 ' || k)::jsonb from _k320 where k <> 'NP';
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'IN'
  from (values ('OW', 'owner'), ('CO', 'contador'), ('M1', 'manager'), ('M2', 'manager'), ('MO', 'manager'), ('SA', 'salonero'), ('IN', 'owner')) x(k, rol)
  join _k320 using (k) where p.id = _k320.id;
delete from public.profile_locations where profile_id in (select id from _k320);
insert into public.profile_locations (profile_id, location_id, principal)
select _k320.id, l, pr from (values ('M1', 'santa-teresa', true), ('M2', 'santa-teresa', true), ('M2', 'p320b', false), ('MO', 'p320b', true), ('SA', 'santa-teresa', true)) v(k, l, pr) join _k320 using (k);

-- Casos raros de categoría en p320b. Las familias 6, 20 y 99 no están en su catálogo a propósito.
insert into public.pos_familias (local, familia, nombre, categoria, clase_mix) values
  ('p320b', 2, 'Ficticia 2', 'comida', 'tapa'), ('p320b', 9, 'Ficticia 9', 'menu_especial', null), ('p320b', 17, 'Ficticia 17', 'cortesia', null),
  ('p320b', 28, 'Ficticia 28', 'duenos', null), ('p320b', 30, 'Ficticia 30', 'bebida', null);
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta)
select 'p320b', c, 'Producto ' || c, 2, current_date - 30, current_date from unnest(array['Z1', 'Z2', 'Z3', 'Z4', 'Z5']) c;
insert into public.pos_producto_ajustes (local, codigo, rinde_personas, categoria, clase_mix) values
  ('p320b', 'Z2', 1, 'comida', null), ('p320b', 'Z3', 2, 'bebida', 'plato'), ('p320b', 'Z4', 3, null, 'postre'), ('p320b', 'Z5', 1, 'menu_especial', null);
-- 180 facturas de a tres por minuto (empate de fecha: decide el id), una familia por factura, y 12 líneas cada una.
insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, fecha_cierra, estado, canal, salonero_login, registrado_por, cajero_login, con_servicio, pax_alerta, pax, numero_pedido, total_crc, valor_servido_crc)
select 'p320b', 'F320-' || g, ((current_date - 9)::timestamp + time '19:00' + (g / 3) * interval '1 minute') at time zone 'America/Costa_Rica',
       case when g % 5 > 0 then ((current_date - 8)::timestamp + time '01:00') at time zone 'America/Costa_Rica' end,
       case when g % 29 = 0 then 'X' else 'C' end, case when g % 7 = 0 then 'barra' else 'salon' end, '9' || g % 4, 'salonero',
       case g % 3 when 0 then '111' when 1 then '222' end, false, 'ok', g % 6, 'P' || g, g * 100, g * 90
  from generate_series(1, 180) g;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia, usuario_registra)
select t.id, c.cod, 'Producto ' || coalesce(c.cod, '-'), 1 + g % 3, m * (100 + g), (array[2, 9, 17, 28, 30, 6, 20, 99, null])[1 + g % 9], '9'
  from generate_series(1, 180) g join public.pos_ndf_tickets t on t.local = 'p320b' and t.numero_factura = 'F320-' || g
 -- con «menu_especial» (Z5) la factura entera queda afuera: solo en algunas, para que las otras sumen
 cross join (values ('Z1', 0), ('Z2', 0), ('Z3', 0), (' Z4 ', 0), (null, 0), ('Z5', 1)) c(cod, menu) cross join (values (0), (1)) mm(m)
 where c.menu = 0 or g % 4 = 0;
insert into _t320 values
  ('b', (select array_agg(id) from public.pos_ndf_tickets where local = 'p320b')),
  ('s', (select array_agg(id) from (select id from public.pos_ndf_tickets where local = 'santa-teresa' order by fecha_registra desc limit 60) z)),
  ('v', (select array_agg(id) from (select id from public.pos_ndf_tickets where local = 'santa-teresa' order by fecha_registra desc offset 9000 limit 200) z));
insert into _t320 select 'm', (select ids from _t320 where k = 'b') || (select ids from _t320 where k = 's');

-- Copias de las vigentes, con los mismos permisos.
do $copias$ declare f text; d text; begin
  foreach f in array array['_pos_mix_facturas', '_pos_mix_tapas_equipo', 'pos_ventas_mix', 'pos_ventas_tickets_rango', 'pos_ventas_lineas'] loop
    select replace(pg_get_functiondef(p.oid), 'FUNCTION public.' || f || '(', 'FUNCTION public.v320_' || f || '(') into strict d
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    execute replace(d, 'from public._pos_mix_facturas(', 'from public.v320__pos_mix_facturas(');
    execute format('revoke all on function public.v320_%s from public, anon', f);
    if f !~ '^_' then execute format('grant execute on function public.v320_%s to authenticated', f); end if;
  end loop;
end $copias$;
create function pg_temp.atributos() returns text language sql as $f$
  select string_agg(concat_ws(' ', p.oid::regprocedure, p.proowner::regrole, p.prosecdef, p.proconfig, p.provolatile, p.prolang, p.proparallel, p.procost, p.prorows,
           pg_get_function_result(p.oid), pg_get_function_arguments(p.oid), (select array_agg(x::text order by x::text) from unnest(p.proacl) x), obj_description(p.oid)), E'\n' order by p.proname)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('_pos_mix_facturas', 'pos_ventas_mix', 'pos_ventas_tickets_rango', 'pos_ventas_lineas') $f$;
create function pg_temp.cuerpos() returns text language sql as $f$
  select string_agg(p.proname || ' ' || md5(p.prosrc), ' · ' order by p.proname) from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname in ('_pos_mix_facturas', 'pos_ventas_mix', 'pos_ventas_tickets_rango', 'pos_ventas_lineas') $f$;
create temp table _a320 on commit drop as select pg_temp.atributos() as atr, pg_temp.cuerpos() as cue;

create function pg_temp.soy(p_k text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', case when p_k = 'AN' then '{"role":"anon"}'
    else json_build_object('sub', (select id from _k320 where k = p_k), 'role', 'authenticated')::text end, true);
  if p_k = 'AN' then set local role anon; elsif p_k <> 'PG' then set local role authenticated; end if;
end $f$;
create function pg_temp.err(p_k text, p_q text) returns text language plpgsql as $f$
declare n int;
begin
  perform pg_temp.soy(p_k);
  execute 'select count(*) from public.' || p_q into n;
  reset role;
  return 'sin error';
exception when others then reset role; return sqlstate;
end $f$;
-- Compara, como ese rol, cada fila en su posición. p_esp: 'filas' (tiene que haber), 'cero' o el sqlstate esperado.
create function pg_temp.comp(p_k text, p_q text, p_esp text) returns table (caso text, ok boolean, det text) language plpgsql as $f$
declare d int; a int; b int; e1 text; e2 text;
begin
  caso := p_k || ' ' || p_q;
  begin
    perform pg_temp.soy(p_k);
    execute format('with a as (select row_number() over () n, z::text v from public.v320_%1$s z), b as (select row_number() over () n, z::text v from public.%1$s z)
                    select count(*) filter (where a.v is distinct from b.v), count(a.n), count(b.n) from a full join b using (n)', p_q) into d, a, b;
    reset role;
    ok := d = 0 and case p_esp when 'filas' then a > 0 when 'cero' then a = 0 and b = 0 else false end;
    det := format('%s distintas de %s/%s', d, a, b);
  exception when others then
    reset role;
    e1 := pg_temp.err(p_k, 'v320_' || p_q); e2 := pg_temp.err(p_k, p_q);
    ok := e1 = e2 and e2 = p_esp; det := e1 || ' / ' || e2 || ' ' || sqlerrm;
  end;
  return next;
end $f$;
create function pg_temp.rango(p_local text, p_desde int, p_off int default 0) returns text language sql as $f$
  select format('pos_ventas_tickets_rango(%L, %L, %L, 1000, %s)', p_local, (now() - p_desde * interval '1 day')::date, now()::date + 2, p_off) $f$;
create function pg_temp.lineas(p_t text, p_off int default 0) returns text language sql as $f$
  select format('pos_ventas_lineas((select ids from _t320 where k = %L), 1000, %s)', p_t, p_off) $f$;
create function pg_temp.mix(p_f text, p_local text, p_dias int) returns text language sql as $f$
  select format('%s(%L, %L, %L)', p_f, p_local, now()::date - p_dias, now()::date) $f$;
-- Cuántas veces se llama a una función dentro de una lectura.
create function pg_temp.veces(p_k text, p_q text, p_fn text) returns bigint language plpgsql as $f$
declare v0 bigint; n bigint;
begin
  v0 := coalesce(pg_stat_get_xact_function_calls(p_fn::regprocedure), 0);
  perform pg_temp.soy(p_k);
  execute 'select count(z::text) from public.' || p_q || ' z' into n;
  reset role;
  return coalesce(pg_stat_get_xact_function_calls(p_fn::regprocedure), 0) - v0;
exception when insufficient_privilege then reset role; return -1;
end $f$;

-- La parte corta de la batería: es la que tiene que caer con cada mutación. p_que: qué lectura mirar (null = las tres).
create function pg_temp.corta(p_que text default null) returns table (caso text, ok boolean, det text) language plpgsql as $f$
declare k text; n bigint; f boolean := coalesce(p_que, 'facturas') = 'facturas'; l boolean := coalesce(p_que, 'líneas') = 'líneas'; m boolean := coalesce(p_que, 'mix') = 'mix';
begin
  foreach k in array array['OW', 'CO', 'M1', 'M2', 'MO', 'SA', 'IN', 'NP', 'AN'] loop
    if f then
      return query select * from pg_temp.comp(k, pg_temp.rango('santa-teresa', 3), case when k = 'AN' then '42501' when k in ('OW', 'CO', 'M1', 'M2') then 'filas' else 'cero' end);
      return query select * from pg_temp.comp(k, pg_temp.rango('p320b', 12), case when k = 'AN' then '42501' when k in ('OW', 'CO', 'M2', 'MO') then 'filas' else 'cero' end);
    end if;
    if l then
      return query select * from pg_temp.comp(k, pg_temp.lineas('m'), case when k = 'AN' then '42501' when k in ('SA', 'IN', 'NP') then 'cero' else 'filas' end);
      return query select * from pg_temp.comp(k, pg_temp.lineas('b', 1000), case when k = 'AN' then '42501' when k in ('M1', 'SA', 'IN', 'NP') then 'cero' else 'filas' end);
    end if;
    if m then
      return query select * from pg_temp.comp(k, pg_temp.mix('pos_ventas_mix', 'santa-teresa', 3), case when k in ('OW', 'CO', 'M1', 'M2') then 'filas' else '42501' end);
      return query select * from pg_temp.comp(k, pg_temp.mix('pos_ventas_mix', 'p320b', 12), case when k in ('OW', 'CO', 'M2', 'MO') then 'filas' else '42501' end);
    end if;
  end loop;
  if m then
    return query select * from pg_temp.comp('OW', pg_temp.mix('_pos_mix_facturas', 'santa-teresa', 3), '42501');   -- interna: la API no la llama
    return query select * from pg_temp.comp('PG', pg_temp.mix('_pos_mix_facturas', 'santa-teresa', 3), 'filas');
    return query select * from pg_temp.comp('PG', pg_temp.mix('_pos_mix_facturas', 'p320b', 12), 'filas');
    n := pg_temp.veces('OW', pg_temp.mix('pos_ventas_mix', 'santa-teresa', 3), 'public.pos_categoria_efectiva(integer,text,text)');
    return query select 'mix: la categoría no se resuelve por línea'::text, n between 1 and 100, n || ' llamadas';
  end if;
  foreach k in array array['OW', 'M1'] loop
    if f then
      n := pg_temp.veces(k, pg_temp.rango('santa-teresa', 3), 'public.get_my_role()');
      return query select k || ' facturas: el rol se resuelve una vez', n between 1 and 5, n || ' llamadas';
    end if;
    if l then
      n := pg_temp.veces(k, pg_temp.lineas('s'), 'public.get_my_role()');
      return query select k || ' líneas: el rol se resuelve una vez', n between 1 and 5, n || ' llamadas';
    end if;
  end loop;
  return query select 'dueño, grants, security definer, search_path y firma iguales'::text, pg_temp.atributos() = (select atr from _a320), ''::text;
end $f$;

-- ── P2: el menor de N ─────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.ms(p_k text, p_q text, p_veces int) returns numeric language plpgsql as $f$
declare t0 timestamptz; m numeric; x numeric; n bigint;
begin
  for i in 1..p_veces loop
    t0 := clock_timestamp();
    perform pg_temp.soy(p_k);
    execute 'select count(z::text) from public.' || p_q || ' z' into n;
    reset role;
    x := extract(epoch from clock_timestamp() - t0) * 1000;
    m := least(m, x);
  end loop;
  return round(m, 1);
end $f$;

-- @@320@@

-- ── 1. Paridad, llamadas y permisos ───────────────────────────────────────────────────────────────────────────
insert into _r320 (caso, ok, detalle) select * from pg_temp.corta();
do $larga$ declare k text; i int; n0 bigint; n1 bigint; begin
  for i in 0..13 loop   -- el año entero del dueño, página por página (la última, vacía)
    insert into _r320 (caso, ok, detalle) select c.caso, c.ok or c.det like '0 distintas%', c.det from pg_temp.comp('OW', pg_temp.rango('santa-teresa', 364, i * 1000), 'filas') c;
  end loop;
  foreach k in array array['CO', 'M1', 'M2'] loop
    insert into _r320 (caso, ok, detalle) select * from pg_temp.comp(k, pg_temp.rango('santa-teresa', 364, 3000), 'filas');
    insert into _r320 (caso, ok, detalle) select * from pg_temp.comp(k, pg_temp.lineas('v'), 'filas');
    insert into _r320 (caso, ok, detalle) select * from pg_temp.comp(k, pg_temp.mix('pos_ventas_mix', 'santa-teresa', 60), 'filas');
  end loop;
  insert into _r320 (caso, ok, detalle) select * from pg_temp.comp('PG', pg_temp.mix('_pos_mix_facturas', 'santa-teresa', 364), 'filas');
  insert into _r320 (caso, ok, detalle) select * from pg_temp.comp('OW', pg_temp.mix('pos_ventas_mix', 'santa-teresa', 364), 'filas');
  -- El cuadre entra por el índice: ninguna lectura de la tabla de líneas entera. La copia vieja va de referencia: con las
  -- estadísticas de staging la recorre 1 vez; en una base chica el planificador puede elegir el índice igual.
  set local max_parallel_workers_per_gather = 0;   -- lo que lee un worker no se cuenta acá
  n0 := pg_stat_get_xact_numscans('public.pos_ndf_ticket_lines'::regclass);
  perform pg_temp.veces('OW', pg_temp.mix('pos_ventas_mix', 'santa-teresa', 364), 'public.get_my_role()');
  n1 := pg_stat_get_xact_numscans('public.pos_ndf_ticket_lines'::regclass);
  perform pg_temp.veces('OW', pg_temp.mix('v320_pos_ventas_mix', 'santa-teresa', 364), 'public.get_my_role()');
  insert into _r320 (caso, ok, detalle) values ('mix: la tabla de líneas no se recorre entera', n1 = n0,
    n1 - n0 || ' veces (la vieja, ' || pg_stat_get_xact_numscans('public.pos_ndf_ticket_lines'::regclass) - n1 || ')');
  reset max_parallel_workers_per_gather;
  -- Mi Rendimiento usa la misma lectura por dentro
  insert into _r320 (caso, ok, detalle) select * from pg_temp.comp('PG', '_pos_mix_tapas_equipo(''santa-teresa'', now()::date - 30, now()::date, (select array_agg(distinct salonero_login) from public.pos_ndf_tickets where local = ''santa-teresa'' and salonero_login is not null), 4)', 'filas');
end $larga$;
do $p2$ declare k text; q record; begin
  foreach k in array array['OW', 'M1'] loop
    for q in select * from (values ('facturas, año, primera página', pg_temp.rango('santa-teresa', 364), 3), ('facturas, año, página 12', pg_temp.rango('santa-teresa', 364, 11000), 1),
                                   ('líneas de 200 facturas', pg_temp.lineas('v'), 3), ('mix, año', pg_temp.mix('pos_ventas_mix', 'santa-teresa', 364), 1)) v(que, sql, n) loop
      insert into _p320 (que, rol, antes, despues) select q.que, k, pg_temp.ms(k, 'v320_' || q.sql, q.n), pg_temp.ms(k, q.sql, q.n);
    end loop;
  end loop;
end $p2$;

-- ── 2. Mutaciones: cada una rompe la 320 en un subbloque que se deshace y tiene que hacer caer algo ───────────────
create temp table _m320 (n serial, mutacion text, caen int, primero text) on commit drop;
create function pg_temp.mutar(p_que text, p_fn text, p_de text, p_a text) returns void language plpgsql as $f$
declare d text; c int; pri text;
begin
  begin
    if p_fn is null then execute p_de;
    else
      select pg_get_functiondef(p.oid) into strict d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_fn;
      if (length(d) - length(replace(d, p_de, ''))) / length(p_de) <> 1 then raise exception 'ancla' using errcode = 'P0321'; end if;
      execute replace(d, p_de, p_a);
    end if;
    select count(*), min(z.caso || ' → ' || z.det) into c, pri from pg_temp.corta(regexp_replace(p_que, ':.*', '')) z where not z.ok;
    raise exception 'deshacer' using errcode = 'P0320';
  exception when sqlstate 'P0320' then null;
  end;
  insert into _m320 (mutacion, caen, primero) values (p_que, c, pri);
end $f$;
select pg_temp.mutar('facturas: sin materialized', 'pos_ventas_tickets_rango', 'yo as materialized (', 'yo as (');
select pg_temp.mutar('líneas: sin materialized', 'pos_ventas_lineas', 'yo as materialized (', 'yo as (');
select pg_temp.mutar('facturas: manager de cualquier local', 'pos_ventas_tickets_rango', 't.local = any (yo.locs)', 'true');
select pg_temp.mutar('líneas: manager de cualquier local', 'pos_ventas_lineas', 't.local = any (yo.locs)', 'true');
select pg_temp.mutar('facturas: sin contador', 'pos_ventas_tickets_rango', '(''owner'', ''contador'')', '(''owner'')');
select pg_temp.mutar('líneas: entra el salonero', 'pos_ventas_lineas', '(''owner'', ''contador'')', '(''owner'', ''contador'', ''salonero'')');
select pg_temp.mutar('facturas: otro desempate', 'pos_ventas_tickets_rango', 't.fecha_registra, t.id' || E'\n', 't.fecha_registra, t.id desc' || E'\n');
select pg_temp.mutar('líneas: otro desempate', 'pos_ventas_lineas', 'l.ticket_id, l.id' || E'\n', 'l.ticket_id, l.id desc' || E'\n');
select pg_temp.mutar('mix: ignora la categoría del código', '_pos_mix_facturas', 'a.categoria is null and ', '');
-- (Quitar «and fa.familia is not null» no cae: sin catálogo la regla da cortesía, personal, ingredientes u otros, y el mix solo
--  pregunta por comida y menú. Queda para que la columna dé siempre lo mismo que la función.)
select pg_temp.mutar('mix: pierde líneas sin familia', '_pos_mix_facturas', 'left join fam fa', 'join fam fa');
select pg_temp.mutar('mix: familias de otro local', '_pos_mix_facturas', 'fa where fa.local = p_local', 'fa');
select pg_temp.mutar('mix: categoría por línea', '_pos_mix_facturas', 'when a.categoria is null and', 'when false and');
select pg_temp.mutar('mix: el cuadre pierde lo incluido', 'pos_ventas_mix', 'x.ticket_id = tk.id offset 0', 'x.ticket_id = tk.id and x.monto > 0 offset 0');
select pg_temp.mutar('facturas: anon puede leer', null, 'grant execute on function public.pos_ventas_tickets_rango(text,timestamptz,timestamptz,integer,integer) to anon', null);
select pg_temp.mutar('mix: la interna, abierta a la API', null, 'grant execute on function public._pos_mix_facturas(text,date,date) to authenticated', null);
select pg_temp.mutar('líneas: sin security definer', null, 'alter function public.pos_ventas_lineas(uuid[],integer,integer) security invoker', null);
insert into _r320 (caso, ok, detalle) select 'mutación: ' || mutacion, coalesce(caen, 0) > 0, coalesce(caen, 0) || ' caen' from _m320;

-- ── 3. Guardas y vuelta atrás ─────────────────────────────────────────────────────────────────────────────────
-- @@320G@@
create function pg_temp.frena(p_fn text) returns boolean language plpgsql as $f$
begin execute 'select pg_temp.' || p_fn || '()'; return false;
exception when raise_exception then return sqlerrm like '%se para sin tocar nada%'; end $f$;
insert into _r320 (caso, ok) values ('la 320 no se aplica dos veces', pg_temp.frena('guarda_mig'));
insert into _r320 (caso, ok) values ('la guarda de la vuelta atrás deja pasar con la 320 puesta', not pg_temp.frena('guarda_rb'));

-- @@320R@@

insert into _r320 (caso, ok, detalle) select 'vuelta atrás: cuerpos vigentes de antes', pg_temp.cuerpos() = cue, pg_temp.cuerpos() from _a320;
insert into _r320 (caso, ok) select 'vuelta atrás: mismos atributos', pg_temp.atributos() = atr from _a320;
insert into _r320 (caso, ok) values ('la vuelta atrás no se aplica dos veces', pg_temp.frena('guarda_rb'));
insert into _r320 (caso, ok) values ('después de la vuelta atrás, la 320 se puede volver a aplicar', not pg_temp.frena('guarda_mig'));

select case when bool_and(ok) then '320-OK ' else '320-FALLAN ' || count(*) filter (where not ok) || ' de ' end || count(*) || ' casos' as resultado,
       (select json_agg(caso || ' → ' || coalesce(detalle, '') order by n) from _r320 where not ok) as fallan,
       (select json_agg(que || ' · ' || rol || ': ' || antes || ' → ' || despues || ' ms' order by n) from _p320) as p2,
       (select json_agg(mutacion || ': ' || coalesce(caen, 0) || ' · ' || coalesce(primero, '') order by n) from _m320) as mutaciones,
       (select json_agg(detalle order by n) from _r320 where caso like '%una vez' or caso like 'mix: la%') as llamadas
  from _r320;
rollback;
