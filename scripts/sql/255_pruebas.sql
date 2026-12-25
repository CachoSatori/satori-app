-- 255_pruebas · Mix y tapas por persona (A-001): clase de mix, pos_ventas_mix, tapas de Mi Rendimiento.
-- STAGING (ledger ≥ 254) en UNA transacción descartada: lee «antes» (paridad), aplica la 255, corre la batería, mide P2,
-- aplica el rollback y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/255_pruebas.py (--armar --min imprime el SQL para el conector; --mutaciones rompe la 255 a propósito).
--
-- MARCADORES: «-- @@255@@» → cuerpo de la 255 sin begin/commit; «-- @@255R@@» → cuerpo del rollback sin begin/commit;
-- y el marcador MUT (más abajo), donde corta la corrida de mutaciones.
--
-- Todo ficticio. Local santa-teresa, días de 2030 (no hay facturas reales). Usuarios (JWT simulado): OW owner (el primero
-- activo) · CO contador · MS manager de santa-teresa · MN manager de nosara · SA salonero de santa-teresa (login 971) ·
-- SB salonero de santa-teresa (login 972). Empleados E1..E5 con logins 971..975. Calendario: D = lun 14-ene-2030.
begin;
create temp table _r255 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r255 to anon, authenticated;
grant usage on sequence _r255_n_seq to anon, authenticated;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r255 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k255 (k text primary key, id uuid, txt text) on commit drop;
grant select on _k255 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k255 where k = p_k $f$;
create function pg_temp.t(p_k text) returns text language sql stable as $f$ select txt from _k255 where k = p_k $f$;
insert into _k255 (k, id) values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8255-0000000000c0'), ('MS', '00000000-0000-4000-8255-0000000000a1'),
  ('MN', '00000000-0000-4000-8255-0000000000a2'), ('SA', '00000000-0000-4000-8255-00000000005a'),
  ('SB', '00000000-0000-4000-8255-00000000005b');

-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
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

-- ── 0. ANTES de la 255 (paridad, criterio 3): huellas de lo que no puede cambiar ─────────────────────────────────
insert into _k255 (k, txt) values
  ('cash0', (select count(*)::text from public.cash_movements)),
  ('res0', md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_resumen('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('prod0', md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_productos('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('mre0', pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text),
  ('md5mre', (select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s', '', 'g')) from pg_proc where oid = 'public.pos_mi_rendimiento_equipo(text,date,date)'::regprocedure)),
  ('md5cat', (select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s', '', 'g')) from pg_proc where oid = 'public.pos_catalogo_productos(text)'::regprocedure)),
  ('md5gu', (select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s', '', 'g')) from pg_proc where oid = 'public.pos_producto_ajuste_guardar(text,text,integer,text)'::regprocedure)),
  ('aj0', (select md5(string_agg(local || codigo || rinde_personas || coalesce(categoria, '-'), ',' order by local, codigo)) from public.pos_producto_ajustes));
do $p2a$ declare t0 timestamptz := clock_timestamp(); begin
  perform pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-09-02', '2026-11-30')$q$);
  insert into _k255 (k, txt) values ('p2mre0', round(extract(epoch from clock_timestamp() - t0) * 1000)::text);
end $p2a$;

-- @@255@@   (aquí va el cuerpo de la 255 sin begin/commit)

-- Paridad (criterio 3) recién aplicada la 255 y ANTES de cargar facturas ficticias (el disparador de la 198 movería el
-- `catalogo` de pos_ventas_productos con los códigos de prueba).
insert into _k255 (k, txt) values
  ('res1', md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_resumen('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('prod1', md5(pg_temp.como(pg_temp.k('OW'), $q$public.pos_ventas_productos('santa-teresa', '2026-11-01', '2026-11-30')$q$)::text)),
  ('mre1', (pg_temp.como(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-11-01', '2026-11-30')$q$) - 'tapas')::text),
  -- criterio 6 (datos reales): facturas de salón por jornada y turno de caja, para cruzar con «Resumen» (ubicarFacturas)
  ('c6', (select jsonb_object_agg(k, n)::text from (select f.jornada || '|' || f.turno as k, count(*) as n
           from public._pos_mix_facturas('santa-teresa', '2026-11-23', '2026-11-29') f group by 1) x));

-- ── 1. Usuarios y empleados ficticios ────────────────────────────────────────────────────────────────────────
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k255 where k in ('CO', 'MS', 'MN', 'SA', 'SB');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MS', 'manager'), ('MN', 'manager'), ('SA', 'salonero'), ('SB', 'salonero')) x(k, rol)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k255 where k in ('CO', 'MS', 'MN', 'SA', 'SB'));
insert into public.profile_locations (profile_id, location_id) values
  (pg_temp.k('MS'), 'santa-teresa'), (pg_temp.k('MN'), 'nosara'), (pg_temp.k('SA'), 'santa-teresa'), (pg_temp.k('SB'), 'santa-teresa');
insert into _k255 (k, txt) values ('logins_libres', (select (count(*) = 0)::text from public.pos_login_empleado
  where location_id = 'santa-teresa' and login in ('971', '972', '973', '974', '975')));
do $emp$ begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  insert into public.employees (id, full_name, role, location_id, pos_login, profile_id, is_active)
  select ('00000000-0000-4000-8255-00000000000' || i)::uuid, 'Zzm255 E' || i, 'salonero', 'santa-teresa', '97' || i,
         case i when 1 then pg_temp.k('SA') when 2 then pg_temp.k('SB') end, true
    from generate_series(1, 5) i;
  perform set_config('request.jwt.claims', '', true);
end $emp$;

-- ── 2. Facturas ficticias (local santa-teresa, 2030). f(nro, instante CR, caja, cierre CR, salonero, registrado,
--       canal, pax, pedido, total) y l(nro, código, familia, cantidad, monto) ─────────────────────────────────────
create function pg_temp.f(p_nro text, p_en text, p_caja text, p_cierre text, p_sal text, p_reg text, p_canal text,
                          p_pax int, p_ped text, p_total numeric default 1) returns void language sql as $f$
  insert into public.pos_ndf_tickets (local, numero_factura, fecha_registra, fecha_cierra, estado, canal, salonero_login,
    registrado_por, cajero_login, numero_pedido, con_servicio, pax_articulo, pax, pax_alerta, total_crc)
  values ('santa-teresa', 'Z255-' || p_nro, (p_en || '-06')::timestamptz, (p_cierre || '-06')::timestamptz, 'C', p_canal, p_sal,
    p_reg, p_caja, p_ped, true, p_pax, p_pax, 'ok', p_total) $f$;
create function pg_temp.l(p_nro text, p_cod text, p_fam int, p_cant numeric, p_monto numeric) returns void language sql as $f$
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia)
  select t.id, p_cod, 'Ficticio ' || p_cod, p_cant, case when p_cant = 0 then 0 else p_monto / p_cant end, p_monto, p_fam
    from public.pos_ndf_tickets t where t.local = 'santa-teresa' and t.numero_factura = 'Z255-' || p_nro $f$;
-- Caja mañana (111, cierra 16:05) · caja noche (222, cierra 00:30 del día siguiente) · caja desconocida (333).
select pg_temp.f('F1', '2030-01-14 12:00', '111', '2030-01-14 16:05', '971', 'salonero', 'salon', 2, '1');
select pg_temp.l('F1', '638', 3, 1, 20000);   -- combo (rinde 2)
select pg_temp.l('F1', '309', 29, 1, 8000);   -- bento (mediodía)
select pg_temp.l('F1', '121', 2, 1, 0);       -- tapa incluida (₡0)
select pg_temp.l('F1', '121', 17, 1, 0);      -- cortesía
select pg_temp.f('F2', '2030-01-14 13:00', '111', '2030-01-14 16:05', '971', 'salonero', 'salon', 0, null);
select pg_temp.l('F2', '121', 2, 2, 7000);
select pg_temp.f('F8', '2030-01-14 12:30', '333', '2030-01-14 16:10', null, 'cajero', 'salon', 3, '8');
select pg_temp.l('F8', '49', 3, 1, 10000);
select pg_temp.f('F10', '2030-01-14 14:00', '111', '2030-01-14 16:05', '02', 'salonero', 'salon', 1, '10');
select pg_temp.l('F10', '121', 2, 1, 3500);
select pg_temp.f('F9', '2030-01-14 14:30', '111', '2030-01-14 16:05', '971', 'salonero', 'delivery', 1, '9');
select pg_temp.l('F9', '121', 2, 5, 17500);
select pg_temp.f('F3', '2030-01-14 20:00', '222', '2030-01-15 00:30', '972', 'salonero', 'salon', 4, '3');
select pg_temp.l('F3', '121', 2, 3, 21000);
select pg_temp.l('F3', '49', 3, 2, 20000);
select pg_temp.l('F3', '911', 3, 1, 6000);
select pg_temp.l('F3', '654', 16, 1, 9000);
select pg_temp.f('F4', '2030-01-14 21:00', '222', '2030-01-15 00:30', '972', 'salonero', 'salon', 1, '4');
select pg_temp.l('F4', 'Z28', 28, 1, 10000);  -- mesa de dueños
select pg_temp.l('F4', '121', 2, 1, 3000);
select pg_temp.f('F5', '2030-01-14 21:30', '222', '2030-01-15 00:30', '972', 'salonero', 'salon', 2, '5', 0);
select pg_temp.l('F5', '121', 2, 1, 0);       -- regalía total
select pg_temp.f('F6', '2030-01-14 22:00', '222', '2030-01-15 00:30', '972', 'salonero', 'salon', 2, '6');
select pg_temp.l('F6', '192', 11, 2, 30000);  -- menú cerrado
select pg_temp.f('F11', '2030-01-15 00:10', '222', '2030-01-15 00:30', '972', 'salonero', 'salon', 2, '11');
select pg_temp.l('F11', '121', 2, 1, 3500);   -- madrugada: jornada del 14
select pg_temp.f('F7', '2030-01-16 01:00', '222', null, '972', 'salonero', 'salon', 1, '7');
select pg_temp.l('F7', '121', 2, 1, 3500);    -- lote ABIERTO de la noche: jornada del 15
-- Mi Rendimiento: el 20 venden 3 personas (971, 972, 973); el 21, cinco (971..975).
do $mr$ declare i int; d text; begin
  foreach d in array array['2030-01-20', '2030-01-21'] loop
    for i in 1 .. case when d = '2030-01-20' then 3 else 5 end loop
      perform pg_temp.f('M' || d || '-' || i || 'a', d || ' 19:00', '222', d || ' 23:00', '97' || i, 'salonero', 'salon', 2, 'a' || i);
      perform pg_temp.l('M' || d || '-' || i || 'a', '121', 2, i, 3500 * i);
      perform pg_temp.l('M' || d || '-' || i || 'a', '49', 3, 2, 20000);
      perform pg_temp.f('M' || d || '-' || i || 'b', d || ' 20:00', '222', d || ' 23:00', '97' || i, 'salonero', 'salon', 2, 'b' || i);
      perform pg_temp.l('M' || d || '-' || i || 'b', '654', 16, 1, 9000);
    end loop;
  end loop;
end $mr$;

-- ── 3. Casos (una función: la corrida de mutaciones la repite con cada función rota) ──────────────────────────
create function pg_temp.mix(p_uid uuid, p_d text, p_h text) returns jsonb language sql as $f$
  select pg_temp.como(p_uid, format('public.pos_ventas_mix(%L, %L, %L)', 'santa-teresa', p_d, p_h)) $f$;
create function pg_temp.tu(p jsonb, p_turno text) returns jsonb language sql as $f$
  select x from jsonb_array_elements(p->'turnos') x where x->>'turno' = p_turno $f$;
create function pg_temp.gr(p jsonb, p_turno text, p_tam text, p_pr boolean) returns jsonb language sql as $f$
  select x from jsonb_array_elements(p->'grupos') x
   where x->>'turno' = p_turno and x->>'tamano' = p_tam and (x->>'principal')::boolean = p_pr $f$;

create function pg_temp.casos() returns void language plpgsql as $casos$
declare j jsonb; j2 jsonb; x jsonb; v text;
begin
  delete from _r255;
  j := pg_temp.mix(pg_temp.k('OW'), '2030-01-14', '2030-01-14');

  -- 01 carga inicial (§3): familias 2/3/16/29 y las excepciones por código; el «rinde» de los combos sigue en 2
  perform pg_temp.r('01 carga inicial: clases por familia y por código; combos con rinde 2',
    (select string_agg(familia || ':' || clase_mix, ',' order by familia) from public.pos_familias
      where local = 'santa-teresa' and clase_mix is not null) = '2:tapa,3:roll,16:plato,29:mediodia'
    and (select count(*) from public.pos_producto_ajustes where local = 'santa-teresa' and clase_mix = 'nigiri_sashimi') = 20
    and (select count(*) from public.pos_producto_ajustes where local = 'santa-teresa' and clase_mix = 'combo' and rinde_personas = 2) = 4
    and (select count(*) from public.pos_producto_ajustes a join public.pos_productos p using (local, codigo)
          where a.local = 'santa-teresa' and a.clase_mix = 'sin_clase' and p.familia = 2) = 4
    and (select count(*) from public.pos_producto_ajustes a join public.pos_productos p using (local, codigo)
          where a.local = 'santa-teresa' and a.clase_mix = 'sin_clase' and p.familia = 29) = 10
    and (select md5(string_agg(local || codigo || rinde_personas || coalesce(categoria, '-'), ',' order by local, codigo))
           from public.pos_producto_ajustes where rinde_personas > 1 or categoria is not null) = pg_temp.t('aj0'),
    (select string_agg(coalesce(clase_mix, '-') || ':' || count, ',') from (select clase_mix, count(*) from public.pos_producto_ajustes group by 1) x));

  -- 03 criterio 5: combo 2 a combo y 0 a roll; bento 0 a tapa (1 a mediodía); tapa en ₡0 y cortesía no son vendidas
  x := pg_temp.gr(j, 'mañana', '2', true);
  perform pg_temp.r('03 criterio 5: combo×2, bento a mediodía, ₡0 y cortesía incluidas',
    (x->>'combo')::numeric = 2 and (x->>'roll')::numeric = 0 and (x->>'tapa')::numeric = 0 and (x->>'mediodia')::numeric = 1
    and (x->>'i_tapa')::numeric = 1 and (x->>'mesas')::int = 1 and (x->>'personas')::int = 2, x::text);

  -- 04 afuera enteras: mesa de dueños, regalía total y menú cerrado (no suman mesas ni grupos)
  x := pg_temp.tu(j, 'noche');
  perform pg_temp.r('04 dueños, regalía total y menú cerrado quedan afuera',
    (x->>'fuera_duenos')::int = 1 and (x->>'fuera_regalia')::int = 1 and (x->>'fuera_menu')::int = 1
    and (x->>'mesas')::int = 2 and (x->>'mesas_con_tapa')::int = 2
    and (pg_temp.gr(j, 'noche', '1', false)) is null and (pg_temp.gr(j, 'noche', '2', true)) is null, x::text);

  -- 05 turno y día = los de la caja: 111 mañana, 222 noche (la de las 00:10 es del 14), caja desconocida por la hora
  --    (inferida), lote abierto de la noche a la 01:00 → día anterior
  j2 := pg_temp.mix(pg_temp.k('OW'), '2030-01-15', '2030-01-15');
  perform pg_temp.r('05 criterio 6 (regla): turno y jornada de la caja',
    (pg_temp.tu(j, 'mañana')->>'mesas')::int = 4 and (pg_temp.tu(j, 'mañana')->>'inferidas')::int = 1
    and (pg_temp.gr(j, 'noche', '2', false)->>'tapa')::numeric = 1
    and (pg_temp.tu(j2, 'noche')->>'mesas')::int = 1 and pg_temp.tu(j2, 'mañana') is null
    and jsonb_array_length(pg_temp.mix(pg_temp.k('OW'), '2030-01-16', '2030-01-16')->'turnos') = 0,
    format('14 %s · 15 %s', j->'turnos', j2->'turnos'));

  -- 06 sin pax: fuera de N1/N4 (grupos), dentro de mesas y mesas con tapa; sin pedido se cuenta aparte
  x := pg_temp.tu(j, 'mañana');
  perform pg_temp.r('06 sin pax: en mesas y cobertura, fuera de los grupos',
    (x->>'mesas_con_pax')::int = 3 and (x->>'personas')::int = 6 and (x->>'sin_pax')::int = 1
    and (x->>'sin_pax_sin_pedido')::int = 1 and (x->>'mesas_con_tapa')::int = 2
    and (select sum((g->>'mesas')::int) from jsonb_array_elements(j->'grupos') g where g->>'turno' = 'mañana') = 3, x::text);

  -- 07 por salonero: solo meseros (sin 02 ni caja), sin delivery, por día CR de la factura
  perform pg_temp.r('07 saloneros: 971 (F1+F2), 972 el 14 (F3) y el 15 (F11); sin 02 ni caja ni delivery',
    (select string_agg(s::text, ';' order by s->>0, s->>1) from jsonb_array_elements(j->'saloneros') s)
      = '["971", "2030-01-14", 2, 1, 2, 5, 700000, 3500000];["972", "2030-01-14", 1, 1, 3, 7, 2100000, 5600000];["972", "2030-01-15", 1, 1, 1, 1, 350000, 350000]',
    (j->'saloneros')::text);

  -- 08 permisos de pos_ventas_mix (los de la 198)
  perform pg_temp.r('08 permisos: owner, contador, manager del local sí; manager de otro local, salonero y anon no',
    pg_temp.err(pg_temp.mix(pg_temp.k('CO'), '2030-01-14', '2030-01-14')) = 'ACEPTÓ'
    and pg_temp.err(pg_temp.mix(pg_temp.k('MS'), '2030-01-14', '2030-01-14')) = 'ACEPTÓ'
    and pg_temp.err(pg_temp.mix(pg_temp.k('MN'), '2030-01-14', '2030-01-14')) = '42501'
    and pg_temp.err(pg_temp.mix(pg_temp.k('SA'), '2030-01-14', '2030-01-14')) = '42501'
    and pg_temp.err(pg_temp.mix(null, '2030-01-14', '2030-01-14')) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('OW'), $q$(select count(*) from public._pos_mix_facturas('santa-teresa', '2030-01-14', '2030-01-14'))$q$)) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('SA'), $q$public._pos_mix_tapas_equipo('santa-teresa', '2030-01-14', '2030-01-14', array['972'], 1)$q$)) = '42501'
    and pg_temp.err(pg_temp.mix(pg_temp.k('OW'), '2028-12-01', '2030-01-14')) = '22023',
    pg_temp.mix(pg_temp.k('MN'), '2030-01-14', '2030-01-14')::text);

  -- 09 criterio 4: salonero con 3 personas en el período → sin promedio ni cantidad; con 5 → promedio y mediana
  j2 := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-01-20', '2030-01-20')$q$);
  x := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-01-21', '2030-01-21')$q$);
  perform pg_temp.r('09 criterio 4: tapas con regla de 4; solo lo mío; nada de otros',
    j2->'tapas'->'equipo' = 'null'::jsonb and j2->'tapas'->>'motivo' = 'grupo_chico' and not (j2->'tapas' ? 'de')
    and (j2->'tapas'->'yo'->>'n5')::numeric = 2.50 and (j2->'tapas'->'yo'->>'n7')::numeric = 50.0
    and j2->'tapas'->'local' is not null
    and (x->'tapas'->'equipo'->>'de')::int = 5 and x->'tapas'->'equipo'->'promedio'->>'n5' is not null
    and x->'tapas'->'equipo'->'mediana'->>'n7' is not null
    and (x->'tapas'->'yo'->>'mesas')::int = 2
    and x::text !~ '"97[2-5]"' and x::text !~ 'Zzm255' and j2::text !~ '"97[2-5]"'
    -- «antes» en la misma lectura: el 21 trae lo mío del 20; con 200 días o más, no hay «antes» (P2)
    and x->'tapas'->'antes' = j2->'tapas'->'yo'
    and pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-01-21', '2030-08-08')$q$)->'tapas'->'antes' = 'null'::jsonb
    and pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-01-21', '2030-08-07')$q$)->'tapas'->'antes' = j2->'tapas'->'yo',
    format('20 %s · 21 %s', j2->'tapas', x->'tapas'));

  -- 10 personal sin ventas en el período: no recibe tapas (respuesta «sin_ventas» de la 194, sin cambios)
  j2 := pg_temp.como(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2030-02-01', '2030-02-02')$q$);
  perform pg_temp.r('10 sin ventas: sin tapas', j2->>'motivo' = 'sin_ventas' and not (j2 ? 'tapas'), j2::text);

  -- 11 la puerta de escritura: 5 argumentos guarda la clase; 4 argumentos la conserva; reglas y permisos
  perform pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 1, null, 'plato')$q$);
  v := (select coalesce(clase_mix, '-') from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '121');
  perform pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 3, null)$q$);
  v := v || ',' || (select coalesce(clase_mix, '-') || rinde_personas from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '121');
  perform pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 1, null)$q$);
  v := v || ',' || (select coalesce(clase_mix, '-') || rinde_personas from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '121');
  perform pg_temp.como(pg_temp.k('MS'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 1, null, null)$q$);
  v := v || ',' || (select count(*)::text from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '121');
  perform pg_temp.r('11 guardar: 5 arg guarda, 4 arg conserva, todo por defecto borra; reglas y permisos',
    v = 'plato,plato3,plato1,0'
    and pg_temp.err(pg_temp.como(pg_temp.k('MN'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 1, null, 'tapa')$q$)) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('CO'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 1, null, 'tapa')$q$)) = '42501'
    and pg_temp.err(pg_temp.como(pg_temp.k('OW'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '121', 1, null, 'postre')$q$)) = '22023'
    and pg_temp.err(pg_temp.como(pg_temp.k('OW'), $q$public.pos_producto_ajuste_guardar('santa-teresa', 'Z28', 1, null, null)$q$)) = 'ACEPTÓ'
    and (select count(*) from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '121') = 0,
    v);
  -- deja 121 como estaba (sin fila)

  -- 12 catálogo: clase vigente y propia al final de cada producto; clase de la familia; lista de clases
  j2 := pg_temp.como(pg_temp.k('CO'), $q$public.pos_catalogo_productos('santa-teresa')$q$);
  perform pg_temp.r('12 catálogo con la clase (arreglos crecen por el final)',
    (select p->>8 || '|' || coalesce(p->>9, '-') from jsonb_array_elements(j2->'productos') p where p->>0 = '638') = 'combo|combo'
    and (select p->>8 || '|' || coalesce(p->>9, '-') from jsonb_array_elements(j2->'productos') p where p->>0 = '121') = 'tapa|-'
    and (select p->>8 from jsonb_array_elements(j2->'productos') p where p->>0 = '106') = 'sin_clase'
    and (select f->>4 from jsonb_array_elements(j2->'familias') f where f->>0 = '29') = 'mediodia'
    and jsonb_array_length(j2->'clases_mix') = 7
    and pg_temp.err(pg_temp.como(pg_temp.k('MN'), $q$public.pos_catalogo_productos('santa-teresa')$q$)) = '42501',
    left((j2->'familias')::text, 300));

end $casos$;
-- Casos con datos reales (pesados): una sola vez, fuera de la corrida de mutaciones.
create function pg_temp.casos_reales() returns void language plpgsql as $reales$
declare j2 jsonb; x jsonb; v text;
begin
  -- 02 criterio 1: cuadre contra pos_ventas_productos en salón (ficticio y 90 días reales)
  for x in select * from jsonb_array_elements(jsonb_build_array(
      jsonb_build_array('2030-01-14', '2030-01-14'), jsonb_build_array('2026-09-02', '2026-11-30'))) loop
    j2 := pg_temp.mix(pg_temp.k('OW'), x->>0, x->>1);
    v := concat_ws(' ', v, format('%s: mix %s · productos %s', x->>0,
      (select sum(value::numeric) from jsonb_each_text(j2->'cuadre')),
      (select sum((p->>4)::numeric) from jsonb_array_elements(pg_temp.como(pg_temp.k('OW'),
         format('public.pos_ventas_productos(%L, %L, %L)', 'santa-teresa', x->>0, x->>1))->'productos') p where p->>3 = 'salon')));
  end loop;
  perform pg_temp.r('02 criterio 1: Σ clases + sin_clase + incluidas = unidades de pos_ventas_productos en salón',
    v ~ '^2030-01-14: mix (\d+) · productos \1 2026-09-02: mix (\d+) · productos \2$', v);

  -- 13 criterio 3 (paridad): la 190, la 198 y lo de antes de Mi Rendimiento no cambian; nada en cash_movements (I5)
  perform pg_temp.r('13 criterio 3: Resumen, Productos y Mi Rendimiento sin cambios; I5',
    pg_temp.t('res1') = pg_temp.t('res0') and pg_temp.t('prod1') = pg_temp.t('prod0')
    and pg_temp.t('mre1')::jsonb = pg_temp.t('mre0')::jsonb
    and (select count(*)::text from public.cash_movements) = pg_temp.t('cash0')
    and pg_temp.t('logins_libres') = 'true',
    null);
  -- 16 criterio 6 (datos): la cuenta por jornada y turno queda en el detalle, para cruzarla a mano con la lectura de la
  --    190 del mismo rango (lotes de caja); la regla la cruza con `ubicarFacturas` src/modules/ventas/ventasMix.contrato255.test.ts.
  perform pg_temp.r('16 criterio 6 (datos reales, 23–29 nov): facturas de salón por jornada|turno', pg_temp.t('c6') is not null, pg_temp.t('c6'));
end $reales$;
-- @@255MUT@@   (la corrida de mutaciones corta acá)
select pg_temp.casos();
select pg_temp.casos_reales();

-- ── 4. P2: volumen de prod (staging = copia de prod; 1.800 cuentas y 12.000 líneas por trimestre) ─────────────
create function pg_temp.ms(p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(p_uid, p_sql);
  return round(extract(epoch from clock_timestamp() - t0) * 1000) || ' ms' || case when r ? 'error' then ' ERROR ' || (r->>'error') else '' end;
end $f$;
do $p2$
declare v text;
begin
  v := format('mix 90 d %s · mix 365 d %s · mix 400 d %s · Mi Rendimiento 90 d %s ms antes, %s ahora (salonero %s; 401 d %s; 199 d %s) · filas 365 d: %s salón',
    pg_temp.ms(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2026-09-02', '2026-11-30')$q$),
    pg_temp.ms(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2025-12-01', '2026-11-30')$q$),
    pg_temp.ms(pg_temp.k('OW'), $q$public.pos_ventas_mix('santa-teresa', '2025-10-27', '2026-11-30')$q$),
    pg_temp.t('p2mre0'),
    pg_temp.ms(pg_temp.k('OW'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-09-02', '2026-11-30')$q$),
    pg_temp.ms(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-09-02', '2026-11-30')$q$),
    pg_temp.ms(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2025-10-26', '2026-11-30')$q$),
    pg_temp.ms(pg_temp.k('SA'), $q$public.pos_mi_rendimiento_equipo('santa-teresa', '2026-05-16', '2026-11-30')$q$),
    (select count(*) from public.pos_ndf_tickets where local = 'santa-teresa' and estado = 'C' and canal = 'salon'
      and fecha_registra >= '2025-12-01' and fecha_registra < '2026-12-01'));
  perform pg_temp.r('14 P2 (medición)', v !~ 'ERROR', v);
end $p2$;

-- ── 5. Vuelta atrás (md5 sin espacios ni comentarios: la corrida --min los saca) ──────────────────────────────────────────────────────────────────────────────────────────
-- @@255R@@   (aquí va el cuerpo de scripts/sql/255_rollback.sql sin begin/commit)
select pg_temp.r('15 rollback: las tres funciones con el md5 de antes; sin lo nuevo; sin columnas; check de la 198',
  (select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s', '', 'g')) from pg_proc where oid = 'public.pos_mi_rendimiento_equipo(text,date,date)'::regprocedure) = pg_temp.t('md5mre')
  and (select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s', '', 'g')) from pg_proc where oid = 'public.pos_catalogo_productos(text)'::regprocedure) = pg_temp.t('md5cat')
  and (select md5(regexp_replace(regexp_replace(prosrc, '--[^\n]*', '', 'g'), '\s', '', 'g')) from pg_proc where oid = 'public.pos_producto_ajuste_guardar(text,text,integer,text)'::regprocedure) = pg_temp.t('md5gu')
  and to_regprocedure('public.pos_ventas_mix(text,date,date)') is null
  and to_regprocedure('public._pos_mix_facturas(text,date,date)') is null
  and to_regprocedure('public.pos_producto_ajuste_guardar(text,text,integer,text,text)') is null
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and column_name = 'clase_mix'
                   and table_name in ('pos_familias', 'pos_producto_ajustes'))
  and (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.pos_producto_ajustes'::regclass
        and c.conname = 'pos_producto_ajustes_algo_chk') = 'CHECK (((rinde_personas > 1) OR (categoria IS NOT NULL)))'
  and (select md5(string_agg(local || codigo || rinde_personas || coalesce(categoria, '-'), ',' order by local, codigo))
         from public.pos_producto_ajustes) = pg_temp.t('aj0'));

do $$
declare
  r record;
  v_esp constant int := 16;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r255;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then v_mal := v_mal + greatest(v_esp - v_tot, 1); v_lista := concat_ws(',', v_lista, 'cantidad'); end if;
  if coalesce(current_setting('t255.mut', true), '') ~ '(NO MUERDE|MAL)' then v_mal := v_mal + 1; v_lista := concat_ws(',', v_lista, 'mutaciones'); end if;
  if v_mal > 0 then raise exception '255-FALLAN: % · pasaron % / fallaron % · P2 % · % · fallas: %', v_lista, v_ok, v_mal,
    (select detalle from _r255 where caso like '14 %'), coalesce(current_setting('t255.mut', true), 'sin mutaciones'),
    (select string_agg(left(caso, 3) || ': ' || left(coalesce(detalle, '-'), 400), ' ## ') from _r255 where ok is not true); end if;
  raise exception '255-OK: pasaron % de % · P2 % · %', v_ok, v_esp, (select detalle from _r255 where caso like '14 %'),
    coalesce(current_setting('t255.mut', true), 'sin mutaciones');
end $$;
rollback;
