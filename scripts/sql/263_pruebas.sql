-- 263_pruebas · Clase «postre» en el mix y postres por salonero (sigue a la 255).
-- STAGING (ledger ≥ 261) en UNA transacción descartada: lee «antes» (paridad), aplica la 263, corre la batería, mide P2,
-- aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se arma con scripts/sql/263_pruebas.py --armar (imprime el SQL para el conector). Las mutaciones (R41) van adentro (§3 bis).
--
-- MARCADORES: «-- @@263@@» → cuerpo de la 263 sin begin/commit; «-- @@263R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Local santa-teresa, días de 2030 (no hay facturas reales). Usuarios (JWT simulado): OW owner (el primero
-- activo) · MS manager de santa-teresa · SA salonero de santa-teresa (login 971). Empleados E1..E5 con logins 971..975.
-- Códigos ficticios Z263T (tapa, fam 2), Z263R (roll, fam 3), Z263P (postre, fam 4), Z263L (plato, fam 16).
begin;
create temp table _r263 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r263 to anon, authenticated;
grant usage on sequence _r263_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r263 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k263 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k263 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k263 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k263 where k = p_k $f$;
insert into _k263 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('MS', '00000000-0000-4000-8263-0000000000a1'), ('SA', '00000000-0000-4000-8263-00000000005a');

create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'ACEPTÓ') $f$;
create function pg_temp.md5f(p_fn text) returns text language sql stable as $f$
  select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure(p_fn) $f$;

-- ── 0. ANTES de la 263 (paridad): datos reales de staging, noviembre 2026 ────────────────────────────────────────
insert into _k263 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('res0',  md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_resumen('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('prod0', md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_productos('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('mix0',  pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text),
  ('mre0',  pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text),
  ('md5s',  (select string_agg(pg_temp.md5f(x), ',' order by x) from unnest(array[
              'public.pos_producto_ajuste_guardar(text,text,integer,text,text)', 'public.pos_catalogo_productos(text)',
              'public._pos_mix_facturas(text,date,date)', 'public.pos_ventas_mix(text,date,date)',
              'public._pos_mix_tapas_equipo(text,date,date,text[],integer)', 'public.pos_mi_rendimiento_equipo(text,date,date,uuid)',
              'public.pos_producto_ajuste_guardar(text,text,integer,text)']) x)),
  ('fam0',  (select string_agg(familia || ':' || coalesce(clase_mix, '-'), ',' order by familia) from public.pos_familias where local = 'santa-teresa')),
  ('aj0',   (select md5(string_agg(local || codigo || rinde_personas || coalesce(categoria, '-') || coalesce(clase_mix, '-'), ',' order by local, codigo)) from public.pos_producto_ajustes));
do $p2a$ declare t0 timestamptz := clock_timestamp(); begin
  perform pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2025-12-01', '2026-11-30')$q$);
  insert into _k263 (k, txt) values ('p2mix0', round(extract(epoch from clock_timestamp() - t0) * 1000)::text);
  t0 := clock_timestamp();
  perform pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-09-02', '2026-11-30')$q$);
  insert into _k263 (k, txt) values ('p2mre0', round(extract(epoch from clock_timestamp() - t0) * 1000)::text);
end $p2a$;

-- @@263@@   (aquí va el cuerpo de la 263 sin begin/commit)

-- Paridad recién aplicada la 263 y ANTES de cargar facturas ficticias.
insert into _k263 (k, txt) values
  ('res1',  md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_resumen('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('prod1', md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_productos('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('mix1',  pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text),
  ('mre1',  pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text);
do $p2b$ declare t0 timestamptz := clock_timestamp(); begin
  perform pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2025-12-01', '2026-11-30')$q$);
  insert into _k263 (k, txt) values ('p2mix1', round(extract(epoch from clock_timestamp() - t0) * 1000)::text);
  t0 := clock_timestamp();
  perform pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-09-02', '2026-11-30')$q$);
  insert into _k263 (k, txt) values ('p2mre1', round(extract(epoch from clock_timestamp() - t0) * 1000)::text);
end $p2b$;

-- ── 1. Usuarios y empleados ficticios ────────────────────────────────────────────────────────────────────────
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k263 where k in ('MS', 'SA');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('MS', 'manager'), ('SA', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k263 where k in ('MS', 'SA'));
insert into public.profile_locations (profile_id, location_id) values
  (pg_temp.k('MS'), 'santa-teresa'), (pg_temp.k('SA'), 'santa-teresa');
do $emp$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  insert into public.employees (id, full_name, role, location_id, pos_login, profile_id, is_active)
  select ('00000000-0000-4000-8263-00000000000' || i)::uuid, 'Zzm263 E' || i, 'salonero', 'santa-teresa', '97' || i,
         case i when 1 then pg_temp.k('SA') end, true
    from generate_series(1, 5) i;
  perform set_config('request.jwt.claims', '', true);
end $emp$;

-- ── 2. Facturas ficticias ────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.f(p_nro text, p_en text, p_caja text, p_cierre text, p_sal text, p_pax int, p_ped text,
                          p_total numeric default 1) returns void language sql as $f$
  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, fecha_cierra, estado, canal, salonero_login,
    registrado_por, cajero_login, numero_pedido, con_servicio, pax_articulo, pax, pax_alerta, total_crc)
  values ('santa-teresa', 'Z263-' || p_nro, (p_en || '-06')::timestamptz, (p_cierre || '-06')::timestamptz, 'C', 'salon', p_sal,
    'salonero', p_caja, p_ped, true, p_pax, p_pax, 'ok', p_total) $f$;
create function pg_temp.l(p_nro text, p_cod text, p_fam int, p_cant numeric, p_monto numeric) returns void language sql as $f$
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
  select t.id, p_cod, 'Ficticio ' || p_cod, p_cant, case when p_cant = 0 then 0 else p_monto / p_cant end, p_monto, p_fam
    from public.pos_ndf_tickets t where t.local = 'santa-teresa' and t.numero_factura = 'Z263-' || p_nro $f$;
-- Día 14: mañana (111) y noche (222).
select pg_temp.f('F1', '2030-01-14 12:00', '111', '2030-01-14 16:05', '971', 2, '1');
select pg_temp.l('F1', 'Z263T', 2, 1, 3500);
select pg_temp.l('F1', 'Z263P', 4, 2, 8000);
select pg_temp.l('F1', 'Z263P', 4, 1, 0);       -- postre incluido (₡0)
select pg_temp.l('F1', 'Z263R', 3, 1, 10000);
select pg_temp.f('F2', '2030-01-14 13:00', '111', '2030-01-14 16:05', '971', 2, '2');
select pg_temp.l('F2', 'Z263R', 3, 1, 10000);
select pg_temp.f('F3', '2030-01-14 20:00', '222', '2030-01-15 00:30', '972', 4, '3');
select pg_temp.l('F3', 'Z263P', 4, 1, 4000);
select pg_temp.l('F3', 'Z263L', 16, 1, 9000);
select pg_temp.f('F4', '2030-01-14 21:00', '222', '2030-01-15 00:30', '972', 1, '4');
select pg_temp.l('F4', 'Z28', 28, 1, 10000);    -- mesa de dueños: afuera entera
select pg_temp.l('F4', 'Z263P', 4, 1, 4000);
-- Mi Rendimiento: el 20 venden 3 personas (971..973), el 21 cinco (971..975).
--   día 20: mesa con 2 postres y 2 rolls.  día 21, persona i: mesa «a» con i postres y 2 rolls; mesa «b» con un plato.
do $mr$ declare i int; d text; begin
  foreach d in array array['2030-01-20', '2030-01-21'] loop
    for i in 1 .. case when d = '2030-01-20' then 3 else 5 end loop
      perform pg_temp.f('M' || d || '-' || i || 'a', d || ' 19:00', '222', d || ' 23:00', '97' || i, 2, 'a' || i);
      perform pg_temp.l('M' || d || '-' || i || 'a', 'Z263P', 4, case when d = '2030-01-20' then 2 else i end, 4000 * i);
      perform pg_temp.l('M' || d || '-' || i || 'a', 'Z263R', 3, 2, 20000);
      if d = '2030-01-21' then
        perform pg_temp.f('M' || d || '-' || i || 'b', d || ' 20:00', '222', d || ' 23:00', '97' || i, 2, 'b' || i);
        perform pg_temp.l('M' || d || '-' || i || 'b', 'Z263L', 16, 1, 9000);
      end if;
    end loop;
  end loop;
end $mr$;

-- ── 3. Casos ────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.mix(p_uid uuid, p_d text, p_h text) returns jsonb language sql as $f$
  select pg_temp.como(p_uid, format('public.pos_ventas_mix(%L, %L, %L)', 'santa-teresa', p_d, p_h)) $f$;
create function pg_temp.tu(p jsonb, p_turno text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(p->'turnos') x where x->>'turno' = p_turno $f$;
create function pg_temp.gr(p jsonb, p_turno text, p_tam text, p_pr boolean) returns jsonb language sql as $f$
  select x from jsonb_array_elements(p->'grupos') x
   where x->>'turno' = p_turno and x->>'tamano' = p_tam and (x->>'principal')::boolean = p_pr $f$;
create function pg_temp.sal(p jsonb, p_login text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(p->'saloneros') x where x->>0 = p_login $f$;

create function pg_temp.casos() returns void language plpgsql as $casos$
declare j jsonb; a jsonb; b jsonb; x jsonb; y jsonb; v text;
begin
  delete from _r263;
  -- 01 carga: solo la familia 4 pasa a postre; el resto de las familias igual que antes
  perform pg_temp.r('01 carga: familia 4 → postre, las demás sin cambio; ajustes sin cambio',
    (select clase_mix from public.pos_familias where local = 'santa-teresa' and familia = 4) = 'postre'
    and (select string_agg(familia || ':' || coalesce(clase_mix, '-'), ',' order by familia) from public.pos_familias
          where local = 'santa-teresa') = replace(pg_temp.t('fam0'), ',4:-,', ',4:postre,')
    and (select md5(string_agg(local || codigo || rinde_personas || coalesce(categoria, '-') || coalesce(clase_mix, '-'), ',' order by local, codigo))
           from public.pos_producto_ajustes) = pg_temp.t('aj0'),
    (select string_agg(familia || ':' || coalesce(clase_mix, '-'), ',' order by familia) from public.pos_familias where local = 'santa-teresa'));

  -- 02 la puerta y el catálogo: «postre» se guarda (manager de su local), otra clase no; el catálogo la lista
  a := pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '123', 1, null, 'postre')$q$);
  b := pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '123', 1, null, 'helado')$q$);
  j := pg_temp.como(pg_temp.k('OW'), $q$public.pos_catalogo_productos('santa-teresa')$q$);
  perform pg_temp.r('02 guardar «postre» sí, otra no; catálogo con postre antes de sin_clase',
    a->>'error' is null and pg_temp.err(b) = '22023'
    and (select clase_mix from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '123') = 'postre'
    and j->'clases_mix' = '["tapa", "roll", "nigiri_sashimi", "combo", "plato", "mediodia", "postre", "sin_clase"]'::jsonb
    and (select p->>8 from jsonb_array_elements(j->'productos') p where p->>0 = '123') = 'postre'
    and (select p->>4 from jsonb_array_elements(j->'familias') p where (p->>0)::int = 4) = 'postre',
    coalesce(a::text, '') || ' | ' || coalesce(b::text, ''));
  perform pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '123', 1, null, null)$q$);

  -- 03 pos_ventas_mix del 14: postres por grupo, por turno, incluidas, dueños afuera, tapas igual
  j := pg_temp.mix(pg_temp.k('OW'), '2030-01-14', '2030-01-14');
  x := pg_temp.gr(j, 'mañana', '2', false);
  perform pg_temp.r('03 grupo mañana·2·sin principal: 2 postres vendidos y 1 incluido; tapa 1; roll 2',
    (x->>'postre')::numeric = 2 and (x->>'i_postre')::numeric = 1 and (x->>'tapa')::numeric = 1 and (x->>'roll')::numeric = 2
    and (x->>'mesas')::int = 2 and (x->>'personas')::int = 4
    and (pg_temp.gr(j, 'noche', '3-4', true)->>'postre')::numeric = 1
    and j->'clases' = '["tapa", "roll", "nigiri_sashimi", "combo", "plato", "mediodia", "postre"]'::jsonb, x::text);
  perform pg_temp.r('04 por turno: mesas con postre y unidades (la de dueños queda afuera)',
    (pg_temp.tu(j, 'mañana')->>'mesas_con_postre')::int = 1 and (pg_temp.tu(j, 'mañana')->>'u_postre')::numeric = 2
    and (pg_temp.tu(j, 'noche')->>'mesas_con_postre')::int = 1 and (pg_temp.tu(j, 'noche')->>'u_postre')::numeric = 1
    and (pg_temp.tu(j, 'noche')->>'fuera_duenos')::int = 1 and (pg_temp.tu(j, 'mañana')->>'mesas_con_tapa')::int = 1,
    (j->'turnos')::text);
  -- arreglo de saloneros: los 8 de la 255 igual, + [8] mesas con postre, [9] unidades de postre
  x := pg_temp.sal(j, '971'); y := pg_temp.sal(j, '972');
  perform pg_temp.r('05 saloneros: 10 valores; 971 → 1 mesa con postre y 2 postres; 972 → 1 y 1',
    jsonb_array_length(x) = 10 and (x->>2)::int = 2 and (x->>3)::int = 1 and (x->>8)::int = 1 and (x->>9)::numeric = 2
    and (y->>8)::int = 1 and (y->>9)::numeric = 1, x::text || ' ' || y::text);
  perform pg_temp.r('06 cuadre: el balde postre suma todo lo vendido en postres (también la mesa de dueños)',
    (j->'cuadre'->>'postre')::numeric = 4 and (j->'cuadre'->>'incluidas')::numeric >= 1, (j->'cuadre')::text);

  -- 07 Mi Rendimiento del salonero (5 personas el 21): N8 y N9 míos, «antes» (el 20) y promedio/mediana del equipo
  a := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-01-21', '2030-01-21')$q$);
  x := a->'tapas';
  perform pg_temp.r('07 mis postres: N8 2,5 y N9 50; antes N8 5 y N9 100; equipo de 5: promedio N8 4,69, mediana 5, N9 50',
    (x->'yo'->>'n8')::numeric = 2.5 and (x->'yo'->>'n9')::numeric = 50
    and (x->'antes'->>'n8')::numeric = 5 and (x->'antes'->>'n9')::numeric = 100
    and (x->'equipo'->>'de')::int = 5 and (x->'equipo'->'promedio'->>'n8')::numeric = 4.69
    and (x->'equipo'->'mediana'->>'n8')::numeric = 5 and (x->'equipo'->'promedio'->>'n9')::numeric = 50
    and (x->'local'->>'n8') is not null and x->'yo' ? 'n5', x::text);
  -- 07b «Ver como» (261): el owner mirando al salonero recibe EXACTAMENTE las mismas tapas y postres
  b := pg_temp.como(pg_temp.k('OW'), format('public.pos_mi_rendimiento_equipo(%L, %L, %L, %L::uuid)', 'santa-teresa', '2030-01-21', '2030-01-21',
         '00000000-0000-4000-8263-000000000001'));
  perform pg_temp.r('07b «Ver como» del owner = lo que recibe el salonero (tapas y postres)', b->'tapas' = a->'tapas', coalesce((b->'tapas')::text, b::text));
  -- 08 regla de 4: el 20 venden 3 → sin equipo (ni cuántas son), con lo mío y el local
  b := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-01-20', '2030-01-20')$q$);
  perform pg_temp.r('08 con 3 personas: sin promedio del equipo, motivo grupo_chico; lo mío N8 5',
    b->'tapas'->'equipo' = 'null'::jsonb and b->'tapas'->>'motivo' = 'grupo_chico' and (b->'tapas'->'yo'->>'n8')::numeric = 5
    and b->'tapas'->'local' is not null, (b->'tapas')::text);
  -- 09 privacidad: nada de logins ni nombres de otros en lo que recibe el salonero
  v := (a->'tapas')::text;
  perform pg_temp.r('09 privacidad: tapas del salonero sin logins ni nombres',
    v !~ '97[2-5]' and v !~ 'Zzm263' and (select array_agg(k order by k) from jsonb_object_keys(a->'tapas'->'equipo') k) = array['de', 'mediana', 'promedio'],
    v);
  -- 10 permisos sin cambio: salonero y anon no leen pos_ventas_mix; nadie de la API lee las internas
  perform pg_temp.r('10 permisos: pos_ventas_mix sin salonero ni anon; internas cerradas',
    pg_temp.err(pg_temp.mix(pg_temp.k('SA'), '2030-01-14', '2030-01-14')) = '42501'
    and pg_temp.err(pg_temp.mix(null, '2030-01-14', '2030-01-14')) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('OW'), $q$(select count(*) from public._pos_mix_facturas('santa-teresa', '2030-01-14', '2030-01-14'))$q$)) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('SA'), $q$public._pos_mix_tapas_equipo('santa-teresa', '2030-01-21', '2030-01-21', array['972'], 1)$q$)) = '42501',
    null);
end
$casos$;

-- ── 3 bis. Mutaciones (R41): cada una rompe la 263 en un subbloque que se deshace; tienen que caer sus casos ──────
create temp table _m263 (nombre text, esperan text, cayeron text) on commit drop;
do $mut$
declare m record; v_def text; v_fallan text;
begin
  for m in select * from (values
    ('sin_carga', null, 'update public.pos_familias set clase_mix = null where local = ''santa-teresa'' and familia = 4', null, '01,03,04,05,07'),
    ('n8_con_tapas', 'public._pos_mix_tapas_equipo(text,date,date,text[],integer)',
       'case when pc.uc > 0 then pc.up / pc.uc * 10 end', 'case when pc.uc > 0 then pc.ut / pc.uc * 10 end', '07'),
    ('postre_cuenta_incluidas', 'public._pos_mix_facturas(text,date,date)',
       'filter (where l.tipo = ''v'' and l.clase = ''postre'')', 'filter (where l.clase = ''postre'')', '03,04'),
    ('saloneros_orden', 'public.pos_ventas_mix(text,date,date)',
       'sa.mesas_con_postre, sa.u_postre)', 'sa.u_postre, sa.mesas_con_postre)', '05'),
    ('equipo_sin_regla_4', 'public._pos_mix_tapas_equipo(text,date,date,text[],integer)',
       'case when cu.n >= p_k then', 'case when cu.n >= 1 then', '08'),
    ('catalogo_sin_postre', 'public.pos_catalogo_productos(text)',
       '''mediodia'', ''postre'', ''sin_clase'')', '''mediodia'', ''sin_clase'')', '02')
  ) as x(nombre, fn, viejo, nuevo, esperan) loop
    begin
      if m.fn is null then
        execute m.viejo;
      else
        v_def := pg_get_functiondef(to_regprocedure(m.fn));
        if position(m.viejo in v_def) = 0 then
          raise exception 'MUT:no se encontró el texto a mutar';
        end if;
        execute replace(v_def, m.viejo, m.nuevo);
      end if;
      perform pg_temp.casos();
      select string_agg(left(caso, 2), ',' order by n) into v_fallan from _r263 where not ok;
      raise exception 'MUT:%', coalesce(v_fallan, '');
    exception when others then
      insert into _m263 values (m.nombre, m.esperan, case when sqlerrm like 'MUT:%' then substr(sqlerrm, 5) else 'ERROR ' || sqlerrm end);
    end;
  end loop;
end
$mut$;
-- La corrida buena (sin mutar).
select pg_temp.casos();

-- 11 paridad con datos reales de noviembre (staging): la venta y los productos no se mueven; el mix solo agrega
do $par$
declare m0 jsonb := pg_temp.t('mix0')::jsonb; m1 jsonb := pg_temp.t('mix1')::jsonb;
        r0 jsonb := pg_temp.t('mre0')::jsonb; r1 jsonb := pg_temp.t('mre1')::jsonb;
        c0 numeric; c1 numeric;
begin
  select coalesce(sum(value::numeric), 0) into c0 from jsonb_each_text(m0->'cuadre');
  select coalesce(sum(value::numeric), 0) into c1 from jsonb_each_text(m1->'cuadre');
  perform pg_temp.r('11 paridad: resumen y productos iguales; cuadre total igual; sin_clase(antes) = sin_clase + postre',
    pg_temp.t('res0') = pg_temp.t('res1') and pg_temp.t('prod0') = pg_temp.t('prod1') and c0 = c1
    and (m0->'cuadre'->>'sin_clase')::numeric = coalesce((m1->'cuadre'->>'sin_clase')::numeric, 0) + coalesce((m1->'cuadre'->>'postre')::numeric, 0)
    and (m1->'cuadre'->>'postre')::numeric > 0,
    'antes ' || (m0->'cuadre')::text || ' después ' || (m1->'cuadre')::text);
  perform pg_temp.r('12 paridad: turnos y grupos de la 255 iguales clave por clave (solo se agregan claves de postres)',
    (select bool_and(t0 <@ t1) from jsonb_array_elements(m0->'turnos') with ordinality a(t0, i)
       join jsonb_array_elements(m1->'turnos') with ordinality b(t1, k) on i = k)
    and (select bool_and(g0 <@ g1) from jsonb_array_elements(m0->'grupos') with ordinality a(g0, i)
       join jsonb_array_elements(m1->'grupos') with ordinality b(g1, k) on i = k)
    and jsonb_array_length(m0->'grupos') = jsonb_array_length(m1->'grupos')
    and (select bool_and((s1 - 9 - 8) = s0) from jsonb_array_elements(m0->'saloneros') with ordinality a(s0, i)
       join jsonb_array_elements(m1->'saloneros') with ordinality b(s1, k) on i = k),
    null);
  perform pg_temp.r('13 paridad: Mi Rendimiento igual salvo N8/N9 en tapas; cash_movements igual',
    (r0 - 'tapas') = (r1 - 'tapas') and (r0->'tapas'->'local') <@ (r1->'tapas'->'local')
    and (r0->'tapas'->'equipo'->'promedio') <@ (r1->'tapas'->'equipo'->'promedio')
    and (r1->'tapas'->'local') ? 'n8'
    and (select count(*)::text from public.cash_movements) = pg_temp.t('cash0'),
    null);
end
$par$;

-- ── 4. Vuelta atrás: el rollback deja todo como la 255 ───────────────────────────────────────────────────────
-- @@263R@@   (aquí va el cuerpo del rollback sin begin/commit)
do $rb$ begin
  perform pg_temp.r('14 rollback: las 7 funciones con el md5 de antes; familias como antes; checks sin postre; el mix responde',
    (select string_agg(pg_temp.md5f(x), ',' order by x) from unnest(array[
              'public.pos_producto_ajuste_guardar(text,text,integer,text,text)', 'public.pos_catalogo_productos(text)',
              'public._pos_mix_facturas(text,date,date)', 'public.pos_ventas_mix(text,date,date)',
              'public._pos_mix_tapas_equipo(text,date,date,text[],integer)', 'public.pos_mi_rendimiento_equipo(text,date,date,uuid)',
              'public.pos_producto_ajuste_guardar(text,text,integer,text)']) x) = pg_temp.t('md5s')
    and (select string_agg(familia || ':' || coalesce(clase_mix, '-'), ',' order by familia) from public.pos_familias
          where local = 'santa-teresa') = pg_temp.t('fam0')
    and not exists (select 1 from pg_constraint where conname like '%clase_mix_chk' and pg_get_constraintdef(oid) like '%postre%')
    and pg_temp.mix(pg_temp.k('OW'), '2030-01-14', '2030-01-14') ? 'turnos',
    null);
end $rb$;

select coalesce(string_agg(case when ok then 'OK   ' else 'FALLA' end || ' ' || caso || coalesce(' :: ' || left(detalle, 400), ''), E'\n' order by n), '')
       || E'\nP2 pos_ventas_mix 1 año: ' || pg_temp.t('p2mix0') || ' ms → ' || pg_temp.t('p2mix1') || ' ms'
       || E'\nP2 Mi Rendimiento 90 días: ' || pg_temp.t('p2mre0') || ' ms → ' || pg_temp.t('p2mre1') || ' ms'
       || E'\nMutaciones:\n' || (select string_agg(case when (select bool_and(e = any (string_to_array(cayeron, ','))) from unnest(string_to_array(esperan, ',')) e)
                                              then 'muerde ' else 'NO MUERDE ' end || nombre || ' (esperan ' || esperan || '; cayeron ' || cayeron || ')', E'\n') from _m263)
       || E'\n' || case when bool_and(ok) and count(*) = 15
                          and (select bool_and((select bool_and(e = any (string_to_array(cayeron, ','))) from unnest(string_to_array(esperan, ',')) e)) from _m263)
                     then '263-OK' else '263-FALLAN' end as resultado
  from _r263;
rollback;
