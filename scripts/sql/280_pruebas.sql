-- 280_pruebas · Recetario: «Recetas · lo que falta» (encuesta al jefe del área en Satori Conteo).
-- Corre en Postgres 16 LOCAL (base de scripts/sql/local_armar_base.sh con la 244–271) o en STAGING con el conector, en UNA
-- transacción descartada: aplica la 280, corre los casos, cada MUTACIÓN (función rota a propósito con pg_get_functiondef +
-- replace, en una subtransacción que se deshace), mide P2 (dato del lugar donde corre + volumen sintético), aplica el
-- rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/280_pruebas.py.
-- Resultado: «280-OK …» o «280-FALLAN …».
--
-- MARCADORES: «-- @@280@@» → cuerpo de la 280 sin begin/commit; «-- @@280R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Locales p280a y p280b. OW owner · MA manager de A · CO contador (todos nuevos, de la prueba).
-- Empleados de A: JB jefe de Barra · JC jefe de Cocina · EN sin marca · JX ex jefe de Barra (baja) · JZ jefe de Barra de B.
-- Aparatos (credencial conocida): DB A Barra · DC A Cocina · DA A Barra+Cocina · DR A revocado · DZ B Barra.
-- Fichas (importador simulado): P1 plato sushi (usa S1; línea con insumo fuera del glosario; línea con unidad y cantidad
-- dudosas) · P2 plato barra (usa S2; línea en oz de un insumo en ud) · S2 preparación barra (rinde dudoso) · S1 preparación
-- de cocina referida, sin ficha · P4 plato cocina (lleva el plato P1 = combo; usa S1) · P3 plato cocina sin ingredientes.
-- Venta (fracción): A → P1 0,30 · P2 0,20 · P4 0,10. B → P2 0,50.
begin;
-- @@280@@   (aquí va el cuerpo de la 280 sin begin/commit)
create temp table _r280 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r280 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k280 (k text primary key, id uuid) on commit drop;
grant select on _k280 to anon, authenticated;
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k280 where k = p_k $f$;
insert into _k280 (k, id) values
  ('OW', '00000000-0000-4000-8280-0000000000a0'), ('MA', '00000000-0000-4000-8280-0000000000a1'),
  ('CO', '00000000-0000-4000-8280-0000000000c0'),
  ('JB', '00000000-0000-4000-8280-0000000000e1'), ('JC', '00000000-0000-4000-8280-0000000000e2'),
  ('EN', '00000000-0000-4000-8280-0000000000e3'), ('JX', '00000000-0000-4000-8280-0000000000e4'),
  ('JZ', '00000000-0000-4000-8280-0000000000e5'),
  ('P1', '00000000-0000-4000-8280-000000000a01'), ('P2', '00000000-0000-4000-8280-000000000a02'),
  ('P3', '00000000-0000-4000-8280-000000000a03'), ('P4', '00000000-0000-4000-8280-000000000a04'),
  ('S1', '00000000-0000-4000-8280-000000000b01'), ('S2', '00000000-0000-4000-8280-000000000b02'),
  ('I1', '00000000-0000-4000-8280-000000000c01'), ('I2', '00000000-0000-4000-8280-000000000c02'),
  ('I3', '00000000-0000-4000-8280-000000000c03');

insert into public.locations (id, name) values ('p280a', 'Local Ficticio A'), ('p280b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k280 where k in ('OW', 'MA', 'CO');
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('OW', 'owner'), ('MA', 'manager'), ('CO', 'contador')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (pg_temp.k('MA'), pg_temp.k('CO'));
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p280a', true), (pg_temp.k('CO'), 'p280a', true);
insert into public.employees (id, full_name, role, is_active, location_id) values
  (pg_temp.k('JB'), 'Bruno Ficticio', 'barman', true, 'p280a'), (pg_temp.k('JC'), 'Celia Ficticia', 'cocina', true, 'p280a'),
  (pg_temp.k('EN'), 'Nico Ficticio', 'barman', true, 'p280a'), (pg_temp.k('JX'), 'Xime Ficticia', 'barman', true, 'p280a'),
  (pg_temp.k('JZ'), 'Zoe Ficticia', 'barman', true, 'p280b');
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por, baja_por, baja_en) values
  (pg_temp.k('JB'), 'p280a', 'barra', true, pg_temp.k('OW'), null, null),
  (pg_temp.k('JC'), 'p280a', 'cocina', true, pg_temp.k('OW'), null, null),
  (pg_temp.k('JX'), 'p280a', 'barra', false, pg_temp.k('OW'), pg_temp.k('OW'), now()),
  (pg_temp.k('JZ'), 'p280b', 'barra', true, pg_temp.k('OW'), null, null);
insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por, habilitado_en, vence_en, revocado_en, ultimo_uso)
select l, n, a, encode(sha256(convert_to(c, 'UTF8')), 'hex'), pg_temp.k('OW'), now(), now() + interval '180 days', rv, now()
  from (values ('p280a', 'Tablet 280 DB', array['barra'], repeat('a', 40), null::timestamptz),
               ('p280a', 'Tablet 280 DC', array['cocina'], repeat('b', 40), null),
               ('p280a', 'Tablet 280 DA', array['barra', 'cocina'], repeat('c', 40), null),
               ('p280a', 'Tablet 280 DR', array['barra'], repeat('d', 40), now()),
               ('p280b', 'Tablet 280 DZ', array['barra'], repeat('e', 40), null)) v(l, n, a, c, rv);
insert into _k280 (k, id) select right(nombre, 2), id from public.inv_dispositivos where nombre like 'Tablet 280 %';
create function pg_temp.cred(p_k text) returns text language sql immutable as $f$
  select repeat(case p_k when 'DB' then 'a' when 'DC' then 'b' when 'DA' then 'c' when 'DR' then 'd' else 'e' end, 40) $f$;

-- recetario ficticio (lo que deja el importador 248)
insert into public.inv_receta_insumos (id, nombre, unidad_base, activo) values
  (pg_temp.k('I1'), 'Ficticio 280 agua', 'ml', true), (pg_temp.k('I2'), 'Ficticio 280 pepino', 'ud', true),
  (pg_temp.k('I3'), 'Ficticio 280 viejo', 'g', false);
insert into public.inv_recetas (id, nombre, area, tipo) values
  (pg_temp.k('P1'), 'Ficticio 280 roll uno', 'sushi', 'plato'), (pg_temp.k('P2'), 'Ficticio 280 trago dos', 'barra', 'plato'),
  (pg_temp.k('P3'), 'Ficticio 280 plato tres', 'cocina', 'plato'), (pg_temp.k('P4'), 'Ficticio 280 combo cuatro', 'cocina', 'plato'),
  (pg_temp.k('S1'), 'Ficticio 280 salsa', 'cocina', 'preparacion'), (pg_temp.k('S2'), 'Ficticio 280 almibar', 'barra', 'preparacion');
insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote) values (pg_temp.k('OW'), 'prueba-280', 'p280');
create function pg_temp.imp(p_rec text, p_origen text, p_ref boolean, p_lineas jsonb, p_dudas jsonb) returns void language sql as $f$
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, resultado, corrida_id)
  values (pg_temp.k(p_rec), p_origen, p_ref, md5(p_origen), 'por_completar', p_dudas,
          jsonb_build_object('id_origen', p_origen, 'lineas', p_lineas), 'borrador',
          (select max(id) from public.inv_receta_import_corridas where formato = 'prueba-280'))
  on conflict (receta_id) do update set dudas = excluded.dudas, fuente = excluded.fuente $f$;
select pg_temp.imp('S1', 'ref:cocina:p280 salsa', true, '[]', '[]');
select pg_temp.imp('S2', 'p280-s2', false, '[]', '[{"tipo":"rinde_dudoso","detalle":"rinde «20 servicio»"}]');
select pg_temp.imp('P1', 'p280-p1', false,
  '[{"orden":0,"texto":"Salsa ficticia","sub":"ref:cocina:p280 salsa","unidad":"g","cantidad":10,"valida":true},
    {"orden":1,"texto":"Agua ficticia","sub":null,"insumo":null,"unidad":"ml","cantidad":300,"valida":false},
    {"orden":2,"texto":"Limón ficticio","sub":null,"insumo":"Ficticio 280 pepino","unidad":null,"cantidad":null,"valida":false}]',
  '[{"tipo":"subreceta_sin_ficha","linea":0,"detalle":"sub-receta sin ficha"},
    {"tipo":"insumo_fuera_glosario","linea":1,"detalle":"línea sin insumo del catálogo"},
    {"tipo":"unidad_desconocida","linea":2,"detalle":"unidad «rodaja» fuera de la tabla"},
    {"tipo":"cantidad_invalida","linea":2,"detalle":"cantidad vacía"}]');
select pg_temp.imp('P2', 'p280-p2', false,
  '[{"orden":0,"texto":"Almíbar ficticio","sub":"p280-s2","unidad":"oz","cantidad":1,"valida":true},
    {"orden":1,"texto":"Pepino ficticio","sub":null,"insumo":"Ficticio 280 pepino","unidad":"oz","cantidad":1,"valida":false}]',
  '[{"tipo":"unidad_incompatible","linea":1,"detalle":"línea en oz, insumo en ud"}]');
select pg_temp.imp('P4', 'p280-p4', false,
  '[{"orden":0,"texto":"Roll ficticio","sub":"p280-p1","unidad":"porcion","cantidad":1,"valida":false},
    {"orden":1,"texto":"Salsa ficticia","sub":"ref:cocina:p280 salsa","unidad":"g","cantidad":5,"valida":true}]',
  '[{"tipo":"subreceta_no_preparacion","linea":0,"detalle":"la línea apunta a un plato"},
    {"tipo":"subreceta_sin_ficha","linea":1,"detalle":"sub-receta sin ficha"}]');
select pg_temp.imp('P3', 'p280-p3', false, '[]', '[{"tipo":"sin_ingredientes","detalle":"ninguna línea válida"}]');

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
create function pg_temp.estado_como(p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare v text := '00000';
begin
  begin
    perform set_config('request.jwt.claims', case when p_uid is null then json_build_object('role', 'anon')
                                                  else json_build_object('sub', p_uid, 'role', 'authenticated') end::text, true);
    if p_uid is null then set local role anon; else set local role authenticated; end if;
    execute p_sql;
    raise exception using errcode = 'XX280';
  exception when others then
    if sqlstate <> 'XX280' then v := sqlstate; end if;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
create function pg_temp.luego(p_antes jsonb, p_sql text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  execute 'select (' || p_sql || ')' into v;
  return v;
end $f$;
create function pg_temp.gen(quien text default 'OW') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(quien), 'public.recetario_preguntas_generar()') $f$;
create function pg_temp.prio(loc text, items jsonb, quien text default 'OW') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(quien), format('public.recetario_preguntas_prioridad(%L, %L::jsonb)', loc, items)) $f$;
create function pg_temp.act(loc text, v boolean, quien text default 'OW') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(quien), format('public.recetario_encuesta_activar(%L, %L)', loc, v)) $f$;
create function pg_temp.enc(ap text, area text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.recetario_encuesta(%L, %L)', pg_temp.cred(ap), area)) $f$;
-- pregunta por receta y clave
create function pg_temp.q(rec text, clave text) returns uuid language sql stable as $f$
  select id from public.inv_receta_preguntas where receta_id = pg_temp.k(rec) and clave = $2 $f$;
create function pg_temp.resp(ap text, area text, preg uuid, emp text, cli uuid, tipo text, cant numeric default null,
                             uni text default null, ins text default null, op text default null) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.recetario_encuesta_responder(%L, %L, %L, %L, %L, %L, %L, %L, %L, %L)',
         pg_temp.cred(ap), area, preg, pg_temp.k(emp), cli, tipo, cant, uni, pg_temp.k(ins), op)) $f$;
create function pg_temp.saltar(ap text, area text, preg uuid, emp text) returns jsonb language sql as $f$
  select pg_temp.como(null, format('public.recetario_encuesta_saltar(%L, %L, %L, %L)', pg_temp.cred(ap), area, preg, pg_temp.k(emp))) $f$;
create function pg_temp.lista(ap text, area text) returns text language sql as $f$
  select coalesce(string_agg(r.nombre_corto, ',' order by e.n), '')
    from jsonb_array_elements(pg_temp.enc(ap, area)->'preguntas') with ordinality e(p, n)
    join lateral (select (select k from _k280 where id = q.receta_id) || ':' || q.clave as nombre_corto
                    from public.inv_receta_preguntas q where q.id = (e.p->>'id')::uuid) r on true $f$;
create function pg_temp.ger(quien text default 'OW', loc text default 'p280a') returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.k(quien), format('public.recetario_encuesta_respuestas(%L)', loc)) $f$;
create function pg_temp.nresp(preg uuid) returns bigint language sql as $f$
  select count(*) from public.inv_receta_respuestas where pregunta_id = preg $f$;
create temp table _antes280 on commit drop as
  select (select count(*) from public.inv_receta_versiones) v, (select count(*) from public.inv_receta_lineas) l,
         (select md5(string_agg(receta_id::text || dudas::text, ',' order by receta_id)) from public.inv_receta_importacion) i,
         (select md5(string_agg(id::text || nombre || area || tipo, ',' order by id)) from public.inv_recetas) r;

-- ── generar ────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('G01 generar: manager, contador y anon 42501',
  pg_temp.err(pg_temp.gen('MA')) = '42501' and pg_temp.err(pg_temp.gen('CO')) = '42501'
  and pg_temp.err(pg_temp.como(null, 'public.recetario_preguntas_generar()')) = '42501');
select pg_temp.r('G02 owner genera 7 preguntas (sub-receta sin ficha una sola vez; dos dudas de una línea = una)',
  pg_temp.luego(pg_temp.gen(), '(select count(*) from public.inv_receta_preguntas) = 7'),
  (select string_agg((select k from _k280 where id = receta_id) || ':' || clave || ':' || area, ' ' order by clave) from public.inv_receta_preguntas));
select pg_temp.r('G03 claves y áreas (sushi la contesta cocina)',
  pg_temp.q('S1', 'ficha') is not null and pg_temp.q('P1', 'linea:1:insumo') is not null and pg_temp.q('P1', 'linea:2:cantidad') is not null
  and pg_temp.q('P2', 'linea:1:cantidad') is not null and pg_temp.q('S2', 'rinde') is not null and pg_temp.q('P4', 'linea:0:combo') is not null
  and pg_temp.q('P3', 'sin_ingredientes') is not null
  and (select area from public.inv_receta_preguntas where id = pg_temp.q('P1', 'linea:1:insumo')) = 'cocina'
  and (select count(*) from public.inv_receta_preguntas where area = 'barra') = 2);
select pg_temp.r('G04 insumo en ud con línea en oz: la cantidad se pide en ud',
  (select unidad_familia from public.inv_receta_preguntas where id = pg_temp.q('P2', 'linea:1:cantidad')) = 'ud'
  and (select unidad_familia from public.inv_receta_preguntas where id = pg_temp.q('P1', 'linea:2:cantidad')) is null);
select pg_temp.r('G05 generar dos veces no duplica', pg_temp.luego(pg_temp.gen(),
  $$(select count(*) from public.inv_receta_preguntas) = 7$$) and (pg_temp.gen()->>'nuevas')::int = 0);

-- ── interruptor y prioridad ────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('I01 apagada: el aparato ve activa=false y nada más', (pg_temp.enc('DB', 'barra')->>'activa')::boolean = false
  and (select count(*) from jsonb_object_keys(pg_temp.enc('DB', 'barra'))) = 3);
select pg_temp.r('I02 apagada: responder 42501', pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'JB', gen_random_uuid(), 'no_se')) = '42501');
select pg_temp.r('I03 prender: manager y anon 42501', pg_temp.err(pg_temp.act('p280a', true, 'MA')) = '42501'
  and pg_temp.err(pg_temp.como(null, $$public.recetario_encuesta_activar('p280a', true)$$)) = '42501');
select pg_temp.r('I04 owner prende A', (pg_temp.act('p280a', true)->>'activa')::boolean and (pg_temp.enc('DB', 'barra')->>'activa')::boolean);
select pg_temp.r('PR1 prioridad: manager 42501', pg_temp.err(pg_temp.prio('p280a', '[]', 'MA')) = '42501');
select pg_temp.r('PR2 prioridad inválida: suma > 1, receta desconocida, repetida, parte > 1 → 22023',
  pg_temp.err(pg_temp.prio('p280a', jsonb_build_array(jsonb_build_object('receta_id', pg_temp.k('P1'), 'venta_pct', 0.7),
                                                      jsonb_build_object('receta_id', pg_temp.k('P2'), 'venta_pct', 0.7)))) = '22023'
  and pg_temp.err(pg_temp.prio('p280a', jsonb_build_array(jsonb_build_object('receta_id', gen_random_uuid(), 'venta_pct', 0.1)))) = '22023'
  and pg_temp.err(pg_temp.prio('p280a', jsonb_build_array(jsonb_build_object('receta_id', pg_temp.k('P1'), 'venta_pct', 0.1),
                                                      jsonb_build_object('receta_id', pg_temp.k('P1'), 'venta_pct', 0.1)))) = '22023'
  and pg_temp.err(pg_temp.prio('p280a', jsonb_build_array(jsonb_build_object('receta_id', pg_temp.k('P1'), 'venta_pct', 1.5)))) = '22023');
select pg_temp.r('PR3 owner guarda la prioridad de A y la de B', (pg_temp.prio('p280a', jsonb_build_array(
    jsonb_build_object('receta_id', pg_temp.k('P1'), 'venta_pct', 0.30, 'codigos', 2),
    jsonb_build_object('receta_id', pg_temp.k('P2'), 'venta_pct', 0.20, 'codigos', 1),
    jsonb_build_object('receta_id', pg_temp.k('P4'), 'venta_pct', 0.10, 'codigos', 1)))->>'recetas')::int = 3
  and (pg_temp.prio('p280b', jsonb_build_array(jsonb_build_object('receta_id', pg_temp.k('P2'), 'venta_pct', 0.5)))->>'recetas')::int = 1);
select pg_temp.r('PR4 sub-receta hereda la de los platos que la usan (S1 = P1 + P4; S2 = P2; P1 lo usa P4)',
  (select jsonb_object_agg((select k from _k280 where id = x.receta_id), x.venta_pct) from public._recetario_prioridad('p280a') x)
    = jsonb_build_object('P1', 0.40, 'P2', 0.20, 'P4', 0.10, 'S1', 0.40, 'S2', 0.20),
  (select jsonb_object_agg((select k from _k280 where id = x.receta_id), x.venta_pct) from public._recetario_prioridad('p280a') x)::text);
select pg_temp.r('PR5 orden de Cocina: lo que más destraba primero, sin venta al final',
  pg_temp.lista('DC', 'cocina') = 'P1:linea:1:insumo,P1:linea:2:cantidad,S1:ficha,P4:linea:0:combo,P3:sin_ingredientes',
  pg_temp.lista('DC', 'cocina'));
select pg_temp.r('PR6 contador: faltan y destraba (Cocina 5 · 40 %, Barra 2 · 20 %)',
  (pg_temp.enc('DC', 'cocina')->>'faltan')::int = 5 and (pg_temp.enc('DC', 'cocina')->>'destraba_pct')::numeric = 40.0
  and (pg_temp.enc('DB', 'barra')->>'faltan')::int = 2 and (pg_temp.enc('DB', 'barra')->>'destraba_pct')::numeric = 20.0,
  (pg_temp.enc('DC', 'cocina')->>'destraba_pct') || ' / ' || (pg_temp.enc('DB', 'barra')->>'destraba_pct'));
select pg_temp.r('PR7 la prioridad es por local (B: Barra 50 % con su propia venta)', pg_temp.luego(pg_temp.act('p280b', true),
  $$(pg_temp.enc('DZ', 'barra')->>'destraba_pct')::numeric = 50.0$$));

-- ── el aparato: lista blanca y áreas ───────────────────────────────────────────────────────────────────────────────
select pg_temp.r('A01 lista blanca: ninguna clave de plata (ni costo, precio ni monto) en la respuesta del aparato',
  not exists (select 1 from jsonb_object_keys(pg_temp.enc('DC', 'cocina')) k
               where k not in ('local', 'area', 'activa', 'faltan', 'destraba_pct', 'preguntas', 'jefes', 'insumos'))
  and not exists (select 1 from jsonb_array_elements(pg_temp.enc('DC', 'cocina')->'preguntas') e, jsonb_object_keys(e) k
                   where k not in ('id', 'receta', 'receta_tipo', 'tipo', 'texto', 'contexto', 'opciones', 'admite',
                                   'unidad_familia', 'estado', 'venta_pct'))
  and not exists (select 1 from jsonb_array_elements(pg_temp.enc('DC', 'cocina')->'insumos') e, jsonb_object_keys(e) k
                   where k not in ('id', 'nombre', 'unidad_base'))
  and pg_temp.enc('DC', 'cocina')::text !~* '(costo|precio|monto|_cts|crc)');
select pg_temp.r('A02 glosario solo activos (sin el inactivo)', (pg_temp.enc('DC', 'cocina')->'insumos') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('I1')))
  and not (pg_temp.enc('DC', 'cocina')->'insumos') @> jsonb_build_array(jsonb_build_object('id', pg_temp.k('I3'))));
select pg_temp.r('A03 sin credencial, revocado o área ajena: 42501',
  pg_temp.err(pg_temp.como(null, $$public.recetario_encuesta('corta', 'barra')$$)) = '42501'
  and pg_temp.err(pg_temp.enc('DR', 'barra')) = '42501' and pg_temp.err(pg_temp.enc('DB', 'cocina')) = '42501');
select pg_temp.r('A04 el jefe de Barra no ve Cocina (la lista de Barra solo trae Barra)',
  pg_temp.lista('DB', 'barra') = 'S2:rinde,P2:linea:1:cantidad', pg_temp.lista('DB', 'barra'));
select pg_temp.r('A05 «¿Quién responde?»: solo el jefe vigente del área en el local',
  (select string_agg((select k from _k280 where id = (e->>'id')::uuid), ',') from jsonb_array_elements(pg_temp.enc('DB', 'barra')->'jefes') e) = 'JB'
  and (select string_agg((select k from _k280 where id = (e->>'id')::uuid), ',') from jsonb_array_elements(pg_temp.enc('DC', 'cocina')->'jefes') e) = 'JC');
select pg_temp.r('A06 anon y authenticated no leen ni escriben las tablas directo',
  (select bool_and(pg_temp.estado_como(u.id, s.q) = '42501') from (values (null::uuid), (pg_temp.k('MA')), (pg_temp.k('OW'))) u(id),
     (values ('select count(*) from public.inv_receta_preguntas'), ('select count(*) from public.inv_receta_respuestas'),
             ('select count(*) from public.inv_receta_pregunta_prioridad'), ('select count(*) from public.inv_receta_encuesta_config'),
             ('update public.inv_receta_preguntas set estado = ''respondida'''),
             ('insert into public.inv_receta_encuesta_config (location_id, activa) values (''p280a'', true)')) s(q)));

-- ── responder ──────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('R01 responde solo el jefe del área: sin marca, ex jefe, jefe de otro local o de otra área → 42501',
  pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'EN', gen_random_uuid(), 'no_se')) = '42501'
  and pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'JX', gen_random_uuid(), 'no_se')) = '42501'
  and pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'JZ', gen_random_uuid(), 'no_se')) = '42501'
  and pg_temp.err(pg_temp.resp('DA', 'barra', pg_temp.q('S2', 'rinde'), 'JC', gen_random_uuid(), 'no_se')) = '42501');
select pg_temp.r('R02 una pregunta de Cocina por el área Barra → 22023 (aunque el aparato tenga las dos)',
  pg_temp.err(pg_temp.resp('DA', 'barra', pg_temp.q('P3', 'sin_ingredientes'), 'JB', gen_random_uuid(), 'no_se')) = '22023');
select pg_temp.r('R03 valores que no van → 22023 (tipo no admitido, unidad de otra familia, opción ajena, insumo inactivo, cantidad 0, rinde en pizca)',
  pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', gen_random_uuid(), 'insumo', null, null, 'I1')) = '22023'
  and pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', gen_random_uuid(), 'cantidad', 30, 'ml')) = '22023'
  and pg_temp.err(pg_temp.resp('DC', 'cocina', pg_temp.q('P4', 'linea:0:combo'), 'JC', gen_random_uuid(), 'opcion', null, null, null, 'inventada')) = '22023'
  and pg_temp.err(pg_temp.resp('DC', 'cocina', pg_temp.q('P1', 'linea:1:insumo'), 'JC', gen_random_uuid(), 'insumo', null, null, 'I3')) = '22023'
  and pg_temp.err(pg_temp.resp('DC', 'cocina', pg_temp.q('P1', 'linea:2:cantidad'), 'JC', gen_random_uuid(), 'cantidad', 0, 'g')) = '22023'
  and pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'JB', gen_random_uuid(), 'cantidad', 2, 'pizca')) = '22023'
  and (select count(*) from public.inv_receta_respuestas) = 0);
insert into _k280 (k, id) values ('U1', '00000000-0000-4000-8280-00000000f001'), ('U2', '00000000-0000-4000-8280-00000000f002'),
                                 ('U3', '00000000-0000-4000-8280-00000000f003'), ('U4', '00000000-0000-4000-8280-00000000f004'),
                                 ('U5', '00000000-0000-4000-8280-00000000f005');
select pg_temp.r('R04 responder: 2 ud del insumo en ud', pg_temp.luego(
  pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', pg_temp.k('U1'), 'cantidad', 2, 'ud'),
  $$(select estado = 'respondida' from public.inv_receta_preguntas where id = pg_temp.q('P2', 'linea:1:cantidad'))$$));
select pg_temp.r('R05 el mismo envío dos veces (reintento) no duplica', pg_temp.luego(
  pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', pg_temp.k('U1'), 'cantidad', 2, 'ud'),
  $$pg_temp.nresp(pg_temp.q('P2', 'linea:1:cantidad')) = 1$$)
  and (pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', pg_temp.k('U1'), 'cantidad', 2, 'ud')->>'repetida')::boolean);
select pg_temp.r('R06 la misma respuesta con otro envío tampoco escribe otra fila', pg_temp.luego(
  pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', gen_random_uuid(), 'cantidad', 2, 'ud'),
  $$pg_temp.nresp(pg_temp.q('P2', 'linea:1:cantidad')) = 1$$));
select pg_temp.r('R07 corregir («Volver»): fila nueva que reemplaza, la pregunta apunta a la última', pg_temp.luego(
  pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', pg_temp.k('U2'), 'cantidad', 3, 'ud'),
  $$pg_temp.nresp(pg_temp.q('P2', 'linea:1:cantidad')) = 2
    and (select r.cantidad = 3 and r.reemplaza is not null from public.inv_receta_preguntas q join public.inv_receta_respuestas r on r.id = q.respuesta_id
          where q.id = pg_temp.q('P2', 'linea:1:cantidad'))$$));
select pg_temp.r('R08 el id del envío de otra pregunta → 22023',
  pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'JB', pg_temp.k('U1'), 'no_se')) = '22023');
do $r09$
declare v_upd text := 'paso'; v_del text := 'paso';
begin
  begin update public.inv_receta_respuestas set cantidad = 9; exception when others then v_upd := sqlstate; end;
  begin delete from public.inv_receta_respuestas; exception when others then v_del := sqlstate; end;
  perform pg_temp.r('R09b update y delete directos caen con 42501', v_upd = '42501' and v_del = '42501', v_upd || '/' || v_del);
end $r09$;
select pg_temp.r('R10 a gusto: sin cantidad; respuestas de opción e insumo',
  (pg_temp.resp('DC', 'cocina', pg_temp.q('P1', 'linea:2:cantidad'), 'JC', gen_random_uuid(), 'cantidad', null, 'a_gusto')->>'ok')::boolean
  and (pg_temp.resp('DC', 'cocina', pg_temp.q('P4', 'linea:0:combo'), 'JC', gen_random_uuid(), 'opcion', null, null, null, 'combo')->>'ok')::boolean
  and (pg_temp.resp('DC', 'cocina', pg_temp.q('P1', 'linea:1:insumo'), 'JC', gen_random_uuid(), 'insumo', null, null, 'I1')->>'ok')::boolean);
select pg_temp.r('R11 respondida sale de la lista y el contador baja (Cocina: 2 abiertas; P1 ya no traba: destraba = P4 + S1… = 40 % por S1)',
  pg_temp.lista('DC', 'cocina') = 'S1:ficha,P3:sin_ingredientes' and (pg_temp.enc('DC', 'cocina')->>'faltan')::int = 2
  and (pg_temp.enc('DC', 'cocina')->>'destraba_pct')::numeric = 40.0, pg_temp.lista('DC', 'cocina'));

-- ── saltar ─────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('S01 saltar: solo el jefe; la salteada va al final', pg_temp.err(pg_temp.saltar('DC', 'cocina', pg_temp.q('S1', 'ficha'), 'EN')) = '42501'
  and (pg_temp.saltar('DC', 'cocina', pg_temp.q('S1', 'ficha'), 'JC')->>'ok')::boolean
  and pg_temp.lista('DC', 'cocina') = 'P3:sin_ingredientes,S1:ficha', pg_temp.lista('DC', 'cocina'));
select pg_temp.r('S02 una respondida no se salta', not (pg_temp.saltar('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB')->>'ok')::boolean);
select pg_temp.r('S03 una salteada se responde igual', (pg_temp.resp('DC', 'cocina', pg_temp.q('S1', 'ficha'), 'JC', pg_temp.k('U3'), 'no_se')->>'ok')::boolean
  and pg_temp.lista('DC', 'cocina') = 'P3:sin_ingredientes');

-- ── regenerar con respuestas ───────────────────────────────────────────────────────────────────────────────────────
select pg_temp.imp('P3', 'p280-p3', false, '[]', '[]');   -- la ficha se corrigió en Drive
select pg_temp.imp('P1', 'p280-p1', false,
  '[{"orden":0,"texto":"Salsa ficticia","sub":"ref:cocina:p280 salsa","unidad":"g","cantidad":10,"valida":true}]',
  '[{"tipo":"subreceta_sin_ficha","linea":0,"detalle":"sub-receta sin ficha"}]');
select pg_temp.r('G06 regenerar: la abierta que ya no tiene duda se anula; las respondidas quedan', pg_temp.luego(pg_temp.gen(),
  $$(select estado from public.inv_receta_preguntas where id = pg_temp.q('P3', 'sin_ingredientes')) = 'anulada'
    and (select estado from public.inv_receta_preguntas where id = pg_temp.q('P1', 'linea:1:insumo')) = 'respondida'
    and (select count(*) from public.inv_receta_preguntas) = 7$$));
select pg_temp.r('G07 responder una anulada: ya_no_esta, sin fila', (pg_temp.resp('DC', 'cocina', pg_temp.q('P3', 'sin_ingredientes'), 'JC', gen_random_uuid(), 'no_se')->>'ya_no_esta')::boolean
  and pg_temp.nresp(pg_temp.q('P3', 'sin_ingredientes')) = 0);
select pg_temp.imp('P3', 'p280-p3', false, '[]', '[{"tipo":"sin_ingredientes","detalle":"ninguna línea válida"}]');
select pg_temp.r('G08 la duda vuelve: la pregunta vuelve a pendiente (sin duplicar)', pg_temp.luego(pg_temp.gen(),
  $$(select estado from public.inv_receta_preguntas where id = pg_temp.q('P3', 'sin_ingredientes')) = 'pendiente'
    and (select count(*) from public.inv_receta_preguntas) = 7$$));

-- ── gerencia ───────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('M01 owner ve lo respondido con quién, aparato, corregida y veces',
  (select e->'respuesta'->>'quien' = 'Bruno F.' and e->'respuesta'->>'aparato' = 'Tablet 280 DB' and (e->'respuesta'->>'corregida')::boolean
          and (e->'respuesta'->>'veces')::int = 2 and (e->'respuesta'->>'cantidad')::numeric = 3
     from jsonb_array_elements(pg_temp.ger()->'preguntas') e where (e->>'id')::uuid = pg_temp.q('P2', 'linea:1:cantidad'))
  and (pg_temp.ger()->'resumen'->>'respondidas')::int = 5 and (pg_temp.ger()->'resumen'->>'no_se')::int = 1);
select pg_temp.r('M02 gerencia: manager, contador y anon 42501', pg_temp.err(pg_temp.ger('MA')) = '42501' and pg_temp.err(pg_temp.ger('CO')) = '42501'
  and pg_temp.err(pg_temp.como(null, $$public.recetario_encuesta_respuestas('p280a')$$)) = '42501');

-- ── NO aplica nada ─────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.r('N01 fichas, versiones, líneas y recetas sin cambios por la 280 (la importación la cambió la prueba)',
  (select count(*) from public.inv_receta_versiones) = (select v from _antes280)
  and (select count(*) from public.inv_receta_lineas) = (select l from _antes280)
  and (select md5(string_agg(id::text || nombre || area || tipo, ',' order by id)) from public.inv_recetas) = (select r from _antes280));
select pg_temp.r('N02 ninguna función de la 280 escribe el recetario, la importación ni cash_movements', not exists (
  select 1 from pg_proc p where p.proname like any (array['recetario_encuesta%', 'recetario_preguntas_%', '_recetario_usos', '_recetario_cierre',
                                                         '_recetario_prioridad', '_recetario_encuesta_aparato'])
     and p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+public\.(inv_recetas|inv_receta_versiones|inv_receta_lineas|inv_receta_insumos|inv_receta_importacion|cash_movements)\M'));

-- ── mutaciones (cada una en una subtransacción que se deshace) ─────────────────────────────────────────────────────
create temp table _m280 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text, p_antes text default null) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    if p_antes is not null then execute p_antes; end if;
    if p_fn is not null then
      select pg_get_functiondef(p_fn::regprocedure) into v_def;
      if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
      execute replace(v_def, p_de, p_a);
    end if;
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m280 values (p_nombre || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 80) || ')' end,
                              case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- ¿un update directo de una respuesta cae con 42501? (lo que se deshace siempre)
create function pg_temp.upd_cae() returns boolean language plpgsql as $f$
declare v text := 'paso';
begin
  begin update public.inv_receta_respuestas set cantidad = 9; raise exception using errcode = 'XX280';
  exception when others then v := sqlstate; end;
  return v = '42501';
end $f$;
-- el chequeo de A01 como expresión (las mutaciones lo vuelven a correr)
create function pg_temp.a01() returns boolean language sql as $f$
  select not exists (select 1 from jsonb_array_elements(pg_temp.enc('DC', 'cocina')->'preguntas') e, jsonb_object_keys(e) k
                      where k not in ('id', 'receta', 'receta_tipo', 'tipo', 'texto', 'contexto', 'opciones', 'admite',
                                      'unidad_familia', 'estado', 'venta_pct'))
     and pg_temp.enc('DC', 'cocina')::text !~* '(costo|precio|monto|_cts|crc)' $f$;
select pg_temp.mutar('m1 el aparato lee un precio', 'public.recetario_encuesta(text,text)',
  '''estado'', ab.estado, ''venta_pct''', '''estado'', ab.estado, ''precio'', 1, ''venta_pct''', 'pg_temp.a01()');
-- m2: un reintento demorado (envío K1, corrección K2, y vuelve a llegar K1) no duplica gracias al id del envío
select pg_temp.mutar('m2 responder dos veces (reintento del mismo envío) duplica', 'public.recetario_encuesta_responder(text,text,uuid,uuid,uuid,text,numeric,text,uuid,text)',
  'where r.id_cliente = p_id_cliente;', 'where false;',
  $$pg_temp.luego(pg_temp.resp('DC', 'cocina', pg_temp.q('P3', 'sin_ingredientes'), 'JC', pg_temp.k('U4'), 'no_se'), 'true')
    and pg_temp.luego(pg_temp.resp('DC', 'cocina', pg_temp.q('P3', 'sin_ingredientes'), 'JC', pg_temp.k('U5'), 'opcion', null, null, null, 'falta_cargar'), 'true')
    and pg_temp.luego(pg_temp.resp('DC', 'cocina', pg_temp.q('P3', 'sin_ingredientes'), 'JC', pg_temp.k('U4'), 'no_se'),
                      'pg_temp.nresp(pg_temp.q(''P3'', ''sin_ingredientes'')) = 2')$$,
  'alter table public.inv_receta_respuestas drop constraint inv_receta_respuestas_id_cliente_key');
select pg_temp.mutar('m3 responder lo mismo otra vez escribe otra fila', 'public.recetario_encuesta_responder(text,text,uuid,uuid,uuid,text,numeric,text,uuid,text)',
  'if v_prev.tipo = p_tipo and', 'if false and',
  $$pg_temp.luego(pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', gen_random_uuid(), 'cantidad', 3, 'ud'),
    'pg_temp.nresp(pg_temp.q(''P2'', ''linea:1:cantidad'')) = 2')$$);
select pg_temp.mutar('m4 generar dos veces duplica (sin la clave única)', 'public.recetario_preguntas_generar()',
  'on conflict (receta_id, clave) do nothing;', ';',
  $$pg_temp.luego(pg_temp.gen(), '(select count(*) from public.inv_receta_preguntas) = 7')$$,
  'alter table public.inv_receta_preguntas drop constraint inv_receta_preguntas_receta_id_clave_key');
select pg_temp.mutar('m5 el jefe de Barra ve Cocina', 'public.recetario_encuesta(text,text)',
  'where q.area = p_area and', 'where', $$pg_temp.lista('DB', 'barra') = 'S2:rinde,P2:linea:1:cantidad'$$);
select pg_temp.mutar('m6 el jefe de Cocina responde Barra', 'public._recetario_encuesta_aparato(text,text,uuid)',
  'and j.area = p_area and', 'and',
  $$pg_temp.err(pg_temp.resp('DA', 'barra', pg_temp.q('S2', 'rinde'), 'JC', gen_random_uuid(), 'no_se')) = '42501'$$);
select pg_temp.mutar('m7 la sub-receta no hereda', 'public._recetario_prioridad(text)',
  'on p.receta_id = c.anc', 'on p.receta_id = c.des',
  $$(select venta_pct from public._recetario_prioridad('p280a') where receta_id = pg_temp.k('S1')) = 0.40$$);
select pg_temp.mutar('m8 sin interruptor', 'public.recetario_encuesta(text,text)',
  'k.location_id = d.location_id and k.activa', 'true',
  $$pg_temp.luego(pg_temp.act('p280a', false), '(pg_temp.enc(''DB'', ''barra'')->>''activa'')::boolean = false')$$);
select pg_temp.mutar('m9 el manager genera', 'public.recetario_preguntas_generar()',
  'is distinct from ''owner''', 'not in (''owner'', ''manager'')', $$pg_temp.err(pg_temp.gen('MA')) = '42501'$$);
select pg_temp.mutar('m10 no se anula lo que ya no tiene duda', 'public.recetario_preguntas_generar()',
  'update public.inv_receta_preguntas p set estado = ''anulada''', 'update public.inv_receta_preguntas p set estado = p.estado',
  $$pg_temp.luego(pg_temp.gen(), '(select estado from public.inv_receta_preguntas where id = pg_temp.q(''P3'', ''sin_ingredientes'')) = ''anulada''')$$,
  $$select pg_temp.imp('P3', 'p280-p3', false, '[]', '[]')$$);
select pg_temp.mutar('m11 respuestas sin el candado de solo inserción', null, null, null, 'pg_temp.upd_cae()',
  'drop trigger trg_inv_receta_respuestas_solo_inserta on public.inv_receta_respuestas');
select pg_temp.mutar('m12 gerencia abierta al manager', 'public.recetario_encuesta_respuestas(text)',
  'is distinct from ''owner''', 'not in (''owner'', ''manager'')', $$pg_temp.err(pg_temp.ger('MA')) = '42501'$$);
select pg_temp.mutar('m13 responde cualquier empleado (sin la marca de jefe)', 'public._recetario_encuesta_aparato(text,text,uuid)',
  'where j.vigente and', 'where',
  $$pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('S2', 'rinde'), 'JX', gen_random_uuid(), 'no_se')) = '42501'$$);
select pg_temp.mutar('m14 unidad de otra familia aceptada', 'public.recetario_encuesta_responder(text,text,uuid,uuid,uuid,text,numeric,text,uuid,text)',
  'if q.unidad_familia is not null and v_base is distinct from q.unidad_familia then', 'if false then',
  $$pg_temp.err(pg_temp.resp('DB', 'barra', pg_temp.q('P2', 'linea:1:cantidad'), 'JB', gen_random_uuid(), 'cantidad', 30, 'ml')) = '22023'$$);

-- ── P2: dato real del lugar donde corre (importación entera) y volumen sintético ──────────────────────────────────
do $p2real$
declare t0 timestamptz; v jsonb; n int;
begin
  t0 := clock_timestamp();
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  v := public.recetario_preguntas_generar();
  perform set_config('request.jwt.claims', '', true);
  select count(*) into n from public.inv_receta_importacion;
  perform set_config('t280.p2', format('dato real (%s fichas importadas): generar %s ms (%s preguntas en total) · ', n,
    round(extract(epoch from clock_timestamp() - t0) * 1000), v->>'total'), true);
  perform set_config('t280.p2max', round(extract(epoch from clock_timestamp() - t0) * 1000)::text, true);
end $p2real$;
-- sintético: 1500 fichas con 3 dudas cada una (una sub-receta común a todas) y prioridad para 300
insert into public.inv_recetas (id, nombre, area, tipo)
select ('00000000-0000-4000-8281-' || lpad(to_hex(i), 12, '0'))::uuid, 'P2 280 ficha ' || i,
       case i % 3 when 0 then 'barra' when 1 then 'cocina' else 'sushi' end, 'plato'
  from generate_series(1, 1500) i;
insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, resultado, corrida_id)
select ('00000000-0000-4000-8281-' || lpad(to_hex(i), 12, '0'))::uuid, 'p2-280-' || i, false, md5(i::text), 'por_completar',
       '[{"tipo":"insumo_fuera_glosario","linea":0},{"tipo":"cantidad_invalida","linea":1},{"tipo":"subreceta_sin_ficha","linea":2}]'::jsonb,
       jsonb_build_object('lineas', jsonb_build_array(jsonb_build_object('texto', 'x'), jsonb_build_object('texto', 'y'),
                                                      jsonb_build_object('texto', 'z', 'sub', 'ref:cocina:p280 salsa'))),
       'borrador', (select max(id) from public.inv_receta_import_corridas where formato = 'prueba-280')
  from generate_series(1, 1500) i;
do $p2sint$
declare t0 timestamptz; v jsonb; t1 numeric; t2 numeric; t3 numeric; t4 numeric;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  t0 := clock_timestamp();
  v := public.recetario_preguntas_generar();
  t1 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  perform public.recetario_preguntas_prioridad('p280a', (select jsonb_agg(jsonb_build_object('receta_id',
    ('00000000-0000-4000-8281-' || lpad(to_hex(i), 12, '0'))::uuid, 'venta_pct', 0.003)) from generate_series(1, 300) i));
  t2 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  perform public.recetario_encuesta_respuestas('p280a');
  t4 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('request.jwt.claims', '', true);
  t0 := clock_timestamp();
  v := pg_temp.enc('DC', 'cocina');
  t3 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform set_config('t280.p2', current_setting('t280.p2', true) || format('sintético (1506 fichas, %s preguntas, prioridad 300): generar %s ms, prioridad %s ms, lista del aparato %s ms (%s preguntas), gerencia %s ms',
    (select count(*) from public.inv_receta_preguntas), t1, t2, t3, v->>'faltan', t4), true);
  perform set_config('t280.p2max', greatest(current_setting('t280.p2max', true)::numeric, t1, t2, t3, t4)::text, true);
end $p2sint$;
select pg_temp.r('P2 cada llamada < 1500 ms', current_setting('t280.p2max', true)::numeric < 1500, current_setting('t280.p2max', true) || ' ms');

-- ── vuelta atrás ───────────────────────────────────────────────────────────────────────────────────────────────────
-- @@280R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: nada de la 280 queda', to_regclass('public.inv_receta_preguntas') is null
  and to_regclass('public.inv_receta_respuestas') is null and to_regclass('public.inv_receta_pregunta_prioridad') is null
  and to_regclass('public.inv_receta_encuesta_config') is null
  and not exists (select 1 from pg_proc where proname like any (array['recetario_encuesta%', 'recetario_preguntas_%', '_recetario_usos',
                                                                     '_recetario_cierre', '_recetario_prioridad', '_recetario_area_jefe',
                                                                     '_recetario_encuesta_aparato'])));

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r280;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m280;
  if v_ok < v_esp or v_esp <> 45 or v_mut_mal > 0 then
    raise exception '280-FALLAN: pasaron % de % (esperados 45) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, current_setting('t280.p2', true);
  end if;
  raise exception '280-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, current_setting('t280.p2', true);
end
$fin$;
