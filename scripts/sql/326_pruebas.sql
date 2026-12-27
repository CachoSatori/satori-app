-- 326_pruebas · Recetario PR 12: cortesías y comida del personal. En UNA transacción descartada (base local, o staging con el conector). Nunca prod.
-- Se arma con scripts/sql/326_pruebas.py. Resultado: «326-OK …» o «326-FALLAN …». Todo ficticio. La cuenta a mano de las 10 anotaciones está en
-- docs/pases/PASE-326-cortesias-y-personal.md: los números de acá salen de ESA cuenta, no de la función.
-- @@CASOS-322@@   (siembra y casos de la 322, con la 326 puesta)

-- ── siembra propia ──
insert into _k322 (k, id) select x, ('00000000-0000-4000-8326-' || lpad(n::text, 12, '0'))::uuid from unnest(array['JC', 'JB', 'NO', 'JO', 'TAB', 'TOT', 'CD', 'TTA', 'AG']) with ordinality u(x, n);
insert into public.employees (id, full_name, role, is_active, location_id) values (pg_temp.k('JC'), 'Jefa Ficticia', 'cocina', true, 'p322a'), (pg_temp.k('JB'), 'Jefe Ficticio', 'barman', true, 'p322a'),
  (pg_temp.k('NO'), 'Nadie Ficticio', 'cocina', true, 'p322a'), (pg_temp.k('JO'), 'Jefa Otra', 'cocina', true, 'p322b');
insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (pg_temp.k('JC'), 'p322a', 'cocina', pg_temp.k('OW')), (pg_temp.k('JB'), 'p322a', 'barra', pg_temp.k('OW')), (pg_temp.k('JO'), 'p322b', 'cocina', pg_temp.k('OW'));
create function pg_temp.cred(p text) returns text language sql as $f$ select rpad('cred-326-' || p, 40, 'x') $f$;
insert into public.inv_dispositivos (id, location_id, nombre, areas, huella, habilitado_por) values
  (pg_temp.k('TAB'), 'p322a', 'Tablet ficticia', array['cocina', 'barra'], encode(sha256(convert_to(pg_temp.cred('TAB'), 'UTF8')), 'hex'), pg_temp.k('OW')),
  (pg_temp.k('TTA'), 'p322a', 'Tablet de cocina', array['cocina'], encode(sha256(convert_to(pg_temp.cred('TTA'), 'UTF8')), 'hex'), pg_temp.k('OW')),
  (pg_temp.k('TOT'), 'p322b', 'Tablet de otro local', array['cocina'], encode(sha256(convert_to(pg_temp.cred('TOT'), 'UTF8')), 'hex'), pg_temp.k('OW'));
update public.inv_productos set categoria = 'licores' where id = pg_temp.k('W');
-- la tablet: anota el jefe del área; `p_ts` es cuándo la tocó (la tablet la guardó sin señal y salió ahora)
create function pg_temp.an(p_area text, p_fila jsonb, p_ts timestamptz default now(), p_cred text default 'TAB', p_emp text default null, p_id uuid default gen_random_uuid()) returns jsonb language sql as $f$
  select pg_temp.c(null, format('public.inv_fuera_venta_anotar(%L, %L, %L::uuid, %L::jsonb)', pg_temp.cred(p_cred), p_area, pg_temp.k(coalesce(p_emp, case p_area when 'barra' then 'JB' else 'JC' end)),
    jsonb_build_object('id', p_id, 'anotada_en', p_ts, 'reloj', now()) || p_fila)) $f$;
create function pg_temp.ge(p_u text, p_area text, p_fila jsonb, p_l text default 'p322a') returns jsonb language sql as $f$      -- gerencia, con su sesión
  select pg_temp.c(p_u, format('public.inv_fuera_venta_anotar(null, %L, null, %L::jsonb, %L)', p_area, jsonb_build_object('id', gen_random_uuid(), 'anotada_en', now(), 'reloj', now()) || p_fila, p_l)) $f$;
create function pg_temp.fi(p_mot text, p_ficha text, p_cant numeric, p_por text default null) returns jsonb language sql as $f$ select jsonb_strip_nulls(jsonb_build_object('motivo', p_mot, 'receta_id', pg_temp.k(p_ficha), 'cantidad', p_cant, 'por_que', p_por)) $f$;
create function pg_temp.pr(p_mot text, p_prod text, p_cant numeric, p_un text, p_por text default null) returns jsonb language sql as $f$ select jsonb_strip_nulls(jsonb_build_object('motivo', p_mot, 'producto_id', pg_temp.k(p_prod), 'cantidad', p_cant, 'unidad', p_un, 'por_que', p_por)) $f$;
create function pg_temp.co(p_u text default 'CO', p_a date default pg_temp.a(), p_b date default pg_temp.b(), p_l text default 'p322a') returns jsonb language sql as $f$ select pg_temp.c(p_u, format('public.inv_fuera_venta_costo(%L, %L::date, %L::date)', p_l, p_a, p_b)) $f$;
create function pg_temp.je(p_area text default 'cocina', p_emp text default null, p_cred text default 'TAB') returns jsonb language sql as $f$ select pg_temp.c(null, format('public.inv_fuera_venta_jefe(%L, %L, %L::uuid)', pg_temp.cred(p_cred), p_area, pg_temp.k(p_emp))) $f$;
create function pg_temp.ok(p jsonb) returns boolean language sql as $f$ select coalesce((p->>'ok')::boolean, false) $f$;
create function pg_temp.er(p jsonb, p_cod text, p_txt text default '') returns boolean language sql as $f$ select coalesce(left(p->>'error', 5) = p_cod and p->>'error' like '%' || p_txt || '%', false) $f$;
create function pg_temp.re(p jsonb, p_r text) returns jsonb language sql as $f$ select p->'renglones'->p_r $f$;
create function pg_temp.dd() returns timestamptz language sql stable as $f$ select pg_temp.ts(pg_temp.a() + 2, '13:00') $f$;      -- el día A+2, a la una

-- ── S. Sin nada anotado ──
create temp table _antes on commit drop as select pg_temp.cp('barra') as ba, pg_temp.cp('cocina') as co;
create function pg_temp.s01() returns boolean language sql as $f$
  select (x->>'cortesias_sin_detalle')::int = 4 and x->'anotado' = '{"personal": 0, "cortesias": 0, "por_saber": {"personal": 0, "cortesia": 0, "genericas": 1, "dias": 7}, "por_area": {"barra": {"personal": 0, "cortesia": 0, "genericas": 1, "dias": 0}, "cocina": {"personal": 0, "cortesia": 0, "genericas": 1, "dias": 7}}, "sueltos": []}'::jsonb
     and x->'costo_area'->'aparte' = '{"crc": 2160.00, "al_menos": true}'::jsonb and (x->'costo_area'->>'crc')::numeric = 215500 - 2160 and x->'costo_area'->>'firme' = 'false'
     and x->'comparados'->'personal' = '{"crc": 0.00, "al_menos": false}'::jsonb and pg_temp.cp('cocina')->'teorico'->'comparados'->'personal' = '{"crc": null, "al_menos": true}'::jsonb from (select pg_temp.cp()->'teorico' as x) z $f$;
select pg_temp.r('S01 solo con lo del PoS: el costo de Barra ya sale sin las 2 cortesías de TB (₡2 160)', pg_temp.s01(), (pg_temp.cp()->'teorico')::text);

-- ── T. La tablet: comida nueva, anotar, igual que ayer ──
create temp table _t (k text primary key, j jsonb) on commit drop;
insert into _t values ('nueva', pg_temp.c(null, format('public.inv_fuera_venta_comida_nueva(%L, ''cocina'', %L::uuid, %L::uuid, %L)', pg_temp.cred('TAB'), pg_temp.k('JC'), pg_temp.k('CD'), '  Comida   del día A ')));
select pg_temp.r('T01 una comida nueva: ficha de preparación, en su categoría, con el nombre limpio; repetir no crea otra; el mismo nombre con otro id, no', pg_temp.ok(j) and (j->>'nueva')::boolean
  and exists (select 1 from public.inv_recetas r join public.inv_receta_categorias c on c.id = r.categoria_id where r.id = pg_temp.k('CD') and r.nombre = 'Comida del día A' and r.tipo = 'preparacion' and r.area = 'cocina' and c.nombre = 'Comida del personal')
  and (pg_temp.c(null, format('public.inv_fuera_venta_comida_nueva(%L, ''cocina'', %L::uuid, %L::uuid, %L)', pg_temp.cred('TAB'), pg_temp.k('JC'), pg_temp.k('CD'), 'comida del día a'))->>'nueva') = 'false'
  and pg_temp.er(pg_temp.c(null, format('public.inv_fuera_venta_comida_nueva(%L, ''cocina'', %L::uuid, %L::uuid, %L)', pg_temp.cred('TAB'), pg_temp.k('JC'), gen_random_uuid(), 'COMIDA DEL DÍA A')), '22023', 'ya hay una ficha'), j::text) from _t where k = 'nueva';
select pg_temp.r('T02 la comida nueva sale en «Recetas por revisar» del jefe, sin escribir', (select x->>'estado' from jsonb_array_elements(pg_temp.c(null, format('public.recetario_jefe_fichas(%L, ''cocina'', %L::uuid)', pg_temp.cred('TAB'), pg_temp.k('JC')))->'fichas') x where x->>'id' = pg_temp.k('CD')::text) = 'sin_escribir');
create function pg_temp.t03() returns boolean language plpgsql as $f$
declare z jsonb; begin      -- antes de escribir qué lleva ya se anota: sin costo, a la vista
  if not pg_temp.ok(pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), pg_temp.dd())) then return false; end if;
  z := pg_temp.co();
  return pg_temp.re(z, 'personal')->>'crc' is null and (pg_temp.re(z, 'personal')->>'al_menos')::boolean and z->>'sin_costo' = '1' and pg_temp.cp('cocina')->'teorico'->'anotado'->'por_saber'->>'personal' = '1' and pg_temp.g(pg_temp.cp('cocina'), 'P3') = pg_temp.g((select co from _antes), 'P3');
end $f$;
select pg_temp.r('T03 anotada antes de escribir la ficha: cuenta como «sin costo todavía», nunca ₡ 0, y no mueve la diferencia', pg_temp.sin_rastro('pg_temp.t03()'));
-- «Comida del día A»: rinde 10 porciones con 1 000 g de I3 y 500 ml de IJ
select pg_temp.pub('CD', 'I3 1000 g, IJ 500 ml', 10);
insert into public.inv_recetas (id, nombre, area, tipo) values (pg_temp.k('AG'), 'Ficha Ficticia AG 326', 'cocina', 'preparacion');
create function pg_temp.t04() returns boolean language plpgsql as $f$
declare j jsonb; v_ayer date := public._inv_fuera_venta_dia(now()) - 1; begin
  if pg_temp.je()->'ultima' <> 'null'::jsonb then return false; end if;
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), pg_temp.ts(v_ayer, '20:00')), pg_temp.an('cocina', pg_temp.fi('personal', 'T3', 2), pg_temp.ts(v_ayer, '20:05')), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 9), pg_temp.ts(v_ayer - 1, '20:00'));
  j := pg_temp.je()->'ultima';
  return j->>'nombre' = 'Comida del día A' and j->>'cantidad' = '14' and j->>'unidad' = 'porcion' and j->>'dia' = v_ayer::text and j->>'turno' = 'noche';
end $f$;
select pg_temp.r('T04 «Igual que ayer» trae la última comida de un turno anterior, con sus porciones; sin nada anotado, no la inventa', pg_temp.sin_rastro('pg_temp.t04()'));
create function pg_temp.t05() returns boolean language plpgsql as $f$
declare v uuid := gen_random_uuid(); a jsonb; b jsonb; x jsonb; begin
  a := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), pg_temp.dd(), 'TAB', null, v); b := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), pg_temp.dd(), 'TAB', null, v); x := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 15), pg_temp.dd(), 'TAB', null, v);
  return a->>'repetida' = 'false' and b->>'repetida' = 'true' and pg_temp.er(x, '23505') and (select count(*) = 1 and max(dia) = pg_temp.a() + 2 and max(momento) = pg_temp.dd() from public.inv_consumo_fuera_venta where location_id = 'p322a');
end $f$;
select pg_temp.r('T05 sin señal: sale después, con su día y su hora; el reintento es la misma fila; el mismo id con otra cosa se rechaza', pg_temp.sin_rastro('pg_temp.t05()'));
create function pg_temp.t06() returns boolean language plpgsql as $f$ begin      -- 00:30 es de la noche anterior; 05:01, del día
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), pg_temp.ts(pg_temp.a() + 3, '00:30')), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 2), pg_temp.ts(pg_temp.a() + 3, '05:01'));
  return (select string_agg(cantidad || ':' || (dia - pg_temp.a()) || ':' || public._inv_fuera_venta_turno(momento), ' ' order by cantidad) from public.inv_consumo_fuera_venta where location_id = 'p322a') = '1:2:noche 2:3:mediodia';
end $f$;
select pg_temp.r('T06 lo anotado después de medianoche es de esa noche: el conteo es a la apertura', pg_temp.sin_rastro('pg_temp.t06()'));

-- ── P. Permisos y privacidad ──
create function pg_temp.p01() returns boolean language sql as $f$      -- cada uno de estos, rechazado
  select bool_and(pg_temp.er(x, '42501')) from unnest(array[
    pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now(), 'TAB', 'NO'), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now(), 'TAB', 'JB'), pg_temp.an('barra', pg_temp.fi('personal', 'TA', 1), now(), 'TTA'),
    pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now(), 'TOT'), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now(), 'no-existe'), pg_temp.je('cocina', 'JC', 'no-existe'), pg_temp.je('barra', 'JB', 'TTA')]) x $f$;
select pg_temp.r('P11 por aparato: quien no es jefe, el jefe de la otra área, un área que la tablet no tiene, la tablet de otro local y una credencial cualquiera: 42501', pg_temp.p01());
create function pg_temp.p02() returns boolean language sql as $f$
  select bool_and(pg_temp.er(pg_temp.ge(u, 'cocina', pg_temp.fi('personal', 'CD', 1)), '42501') and pg_temp.er(pg_temp.co(u), '42501') and pg_temp.er(pg_temp.c(u, 'public.inv_fuera_venta_jefe(null, ''cocina'', null, ''p322a'')'), '42501')) from unnest(array['MB', 'XX', 'CK', 'SA', 'CJ', null]) u $f$;
select pg_temp.r('P12 con sesión: manager de otro local, cuenta inactiva, cocina, salonero, cajero y anon: ni leer, ni anotar, ni ver el costo', pg_temp.p02());
select pg_temp.r('P13 dueño, contador y manager de ese local: sí', (select bool_and(pg_temp.co(u) ? 'renglones' and pg_temp.c(u, 'public.inv_fuera_venta_jefe(null, ''cocina'', null, ''p322a'')') ? 'platos') from unnest(array['OW', 'CO', 'MA']) u) and pg_temp.sin_rastro('pg_temp.ok(pg_temp.ge(''MA'', ''cocina'', pg_temp.fi(''personal'', ''CD'', 1)))'));
create function pg_temp.claves(p jsonb) returns text[] language sql as $f$
  with recursive z(v) as (select p union all select e.value from z cross join lateral (select value from jsonb_each(case when jsonb_typeof(z.v) = 'object' then z.v else '{}' end) union all select value from jsonb_array_elements(case when jsonb_typeof(z.v) = 'array' then z.v else '[]' end)) e)
  select array_agg(distinct k order by k) from z cross join lateral jsonb_object_keys(case when jsonb_typeof(z.v) = 'object' then z.v else '{}' end) k $f$;
create function pg_temp.p04() returns boolean language plpgsql as $f$
declare v text[]; begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14)), pg_temp.an('cocina', pg_temp.fi('cortesia', 'T3', 1, 'invitacion')), pg_temp.an('cocina', pg_temp.fi('personal', 'T3', 1), now() - interval '1 day'), pg_temp.vender(pg_temp.h(), 'T3', 1, 0, '20:00');
  v := pg_temp.claves(pg_temp.je());
  return v <@ array['ahora', 'antes', 'anotado', 'anulada', 'area', 'cantidad', 'codigo', 'comidas', 'del_pos', 'dia', 'factura', 'hoy', 'id', 'jefe', 'jefes', 'momento', 'motivo', 'nombre', 'nota', 'platos', 'por_que', 'pos', 'producto_id', 'productos', 'receta_id', 'repetida', 'sin_comida', 'sin_detalle', 'turno', 'ultima', 'unidad']
     and cardinality(v) >= 28 and pg_temp.claves(pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1))) = array['id', 'ok', 'repetida'];
end $f$;
select pg_temp.r('P14 RC-7: la respuesta del aparato, campo por campo: ni un colón, ni proveedor, ni stock, ni salonero, ni quién anotó', pg_temp.sin_rastro('pg_temp.p04()'), pg_temp.claves(pg_temp.je())::text);
select pg_temp.r('P15 con un solo jefe en el área, la tablet entra directo con él', pg_temp.je()->>'jefe' = pg_temp.k('JC')::text);
create function pg_temp.p05() returns boolean language plpgsql as $f$
declare j jsonb; begin
  insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (pg_temp.k('NO'), 'p322a', 'cocina', pg_temp.k('OW'));
  j := pg_temp.je(); return j->'jefe' = 'null'::jsonb and jsonb_array_length(j->'jefes') = 2 and not j ? 'platos' and not j ? 'anotado'; end $f$;
select pg_temp.r('P16 con dos jefes y sin elegir: ni una ficha', pg_temp.sin_rastro('pg_temp.p05()'));
select pg_temp.r('P17 la tabla: RLS sin políticas, sin grants y sin columna de plata; las internas, para nadie', (select relrowsecurity from pg_class where oid = 'public.inv_consumo_fuera_venta'::regclass) and not exists (select 1 from pg_policies where tablename = 'inv_consumo_fuera_venta')
  and not exists (select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['select', 'insert', 'update', 'delete']) p where has_table_privilege(r, 'public.inv_consumo_fuera_venta', p))
  and not exists (select 1 from information_schema.columns where table_name = 'inv_consumo_fuera_venta' and column_name ~ 'crc|costo|precio|monto')
  and not exists (select 1 from pg_proc p, unnest(array['anon', 'authenticated']) r where p.proname in ('_inv_fuera_venta', '_inv_fichas_costo', '_inv_fuera_venta_quien', '_inv_fuera_venta_dia', '_inv_fuera_venta_turno', '_inv_fuera_venta_candado') and has_function_privilege(r, p.oid, 'execute'))
  and not has_function_privilege('anon', 'public.inv_fuera_venta_costo(text,date,date)', 'execute'));
create function pg_temp.p08() returns boolean language plpgsql as $f$ begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14));
  begin update public.inv_consumo_fuera_venta set cantidad = 1; return false; exception when insufficient_privilege then null; end;
  begin delete from public.inv_consumo_fuera_venta; return false; exception when insufficient_privilege then null; end;
  begin truncate public.inv_consumo_fuera_venta; return false; exception when insufficient_privilege then return true; end;
end $f$;
select pg_temp.r('P18 lo anotado no se cambia, no se borra ni se vacía: ni siquiera el dueño de la base', pg_temp.sin_rastro('pg_temp.p08()'));
create function pg_temp.anular(p_area text, p_id uuid, p_u text default null) returns jsonb language sql as $f$
  select case when p_u is null then pg_temp.c(null, format('public.inv_fuera_venta_anular(%L, %L, %L::uuid, %L::uuid)', pg_temp.cred('TAB'), p_area, pg_temp.k(case p_area when 'barra' then 'JB' else 'JC' end), p_id))
              else pg_temp.c(p_u, format('public.inv_fuera_venta_anular(null, %L, null, %L::uuid, ''p322a'')', p_area, p_id)) end $f$;
create function pg_temp.p09() returns boolean language plpgsql as $f$
declare h uuid := gen_random_uuid(); y uuid := gen_random_uuid(); v uuid := gen_random_uuid(); b boolean; begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now(), 'TAB', null, h), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now() - interval '1 day', 'TAB', null, y), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1), now() - interval '2 days', 'TAB', null, v);
  b := pg_temp.er(pg_temp.anular('barra', h), '22023') and pg_temp.ok(pg_temp.anular('cocina', h)) and pg_temp.anular('cocina', h)->>'repetida' = 'true' and pg_temp.ok(pg_temp.anular('cocina', y)) and pg_temp.er(pg_temp.anular('cocina', v), 'P0001', 'encargado')
     and pg_temp.er(pg_temp.anular('cocina', v, 'MB'), '42501') and pg_temp.ok(pg_temp.anular('cocina', v, 'MA'));
  return b and (select count(*) = 3 and count(anulada_en) = 3 and count(anulada_dispositivo) = 2 and count(anulada_perfil) = 1 from public.inv_consumo_fuera_venta);
end $f$;
select pg_temp.r('P19 anular: el jefe, lo de su área, hasta el día siguiente; después, gerencia; queda la fila con quién la anuló', pg_temp.sin_rastro('pg_temp.p09()'));
select pg_temp.r('P20 lo que no se acepta: cero, negativa, 501 porciones, sin motivo de la cortesía, «otro» sin nota, plato y producto juntos, ficha de la otra área, producto que el área no cuenta, otra unidad, futuro por gerencia', (select bool_and(pg_temp.er(x, '22023')) from unnest(array[
  pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 0)), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', -1)), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 501)), pg_temp.an('cocina', pg_temp.fi('cortesia', 'T3', 1)), pg_temp.an('cocina', pg_temp.fi('cortesia', 'T3', 1, 'otro')),
  pg_temp.an('cocina', pg_temp.fi('personal', 'T3', 1) || jsonb_build_object('producto_id', pg_temp.k('J'))), pg_temp.an('cocina', pg_temp.fi('personal', 'TA', 1)), pg_temp.an('cocina', pg_temp.pr('personal', 'X', 1, 'botella')), pg_temp.an('cocina', pg_temp.pr('personal', 'J', 1, 'g')),
  pg_temp.ge('MA', 'cocina', pg_temp.fi('personal', 'CD', 1) || jsonb_build_object('dia', pg_temp.h() + 2)), pg_temp.an('cocina', '{"motivo": "personal"}'), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 'NaN'))]) x));
create function pg_temp.p21() returns boolean language plpgsql as $f$ begin perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 1) || jsonb_build_object('dia', pg_temp.h() - 30)); return (select max(dia) >= pg_temp.h() - 1 from public.inv_consumo_fuera_venta); end $f$;
select pg_temp.r('P21 la tablet no elige el día: si lo manda, vale el suyo', pg_temp.sin_rastro('pg_temp.p21()'));

-- ── C. Las 10 anotaciones, a mano (PASE-326 §4) ──
create function pg_temp.diez(p_gen boolean default true) returns void language plpgsql as $f$ begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), pg_temp.dd()),                      -- 1 · 14 porciones: 1 400 g de I3 y 700 ml de IJ
    pg_temp.an('barra', pg_temp.fi('personal', 'TA', 6), pg_temp.dd()),                              -- 2 · 6 tragos del personal: 300 ml de X
    pg_temp.an('barra', pg_temp.pr('personal', 'V', 3, 'ud'), pg_temp.dd()),                         -- 3 · 3 unidades de V
    pg_temp.an('cocina', pg_temp.fi('personal', 'INC', 1), pg_temp.dd()),                            -- 4 · incompleta: 100 g de I3 y un ingrediente sin producto
    pg_temp.an('barra', pg_temp.fi('cortesia', 'TB', 2, 'invitacion'), pg_temp.dd()),                -- 5 · 90 ml de X
    pg_temp.an('cocina', pg_temp.fi('cortesia', 'T3', 1, 'error'), pg_temp.dd()),                    -- 6 · 200 g de I3
    pg_temp.an('barra', pg_temp.pr('cortesia', 'W', 1, 'botella', 'degustacion'), pg_temp.dd()),     -- 7 · 1 botella de W, que ninguna ficha lleva
    pg_temp.an('barra', pg_temp.fi('cortesia', 'BOR', 1, 'otro') || '{"nota": "prueba de un trago nuevo"}', pg_temp.dd());      -- 8 · una ficha sin publicar
  perform pg_temp.an('barra', pg_temp.fi('cortesia', 'TA', 50, 'invitacion'), pg_temp.dd(), 'TAB', null, '00000000-0000-4000-8326-00000000aaaa');      -- 9 · anulada
  if not pg_temp.ok(pg_temp.anular('barra', '00000000-0000-4000-8326-00000000aaaa', 'MA')) then raise exception 'no se anuló'; end if;
  if p_gen then perform pg_temp.an('cocina', jsonb_build_object('motivo', 'cortesia', 'receta_id', pg_temp.k('T3'), 'cantidad', 1, 'factura', (select t.numero_factura from public.pos_ndf_tickets t join public.pos_ndf_ticket_lines l on l.ticket_id = t.id where l.codigo_producto = 'CORT' and t.local = 'p322a'), 'codigo', 'CORT')); end if;      -- 10 · la genérica × 4 fue T3
end $f$;
create function pg_temp.i3() returns numeric language sql as $f$ select 230000 / 29800.0 $f$;      -- ₡ el gramo: (30 × 6 000 + 10 × 5 000) ÷ (30 × 760 + 10 × 700)
create function pg_temp.cerca(a numeric, b numeric, t numeric default 0.05) returns boolean language sql as $f$ select coalesce(abs(a - b) < t, false) $f$;
create function pg_temp.c01() returns boolean language plpgsql as $f$
declare z jsonb; begin perform pg_temp.diez(); z := pg_temp.co();
  -- personal = 14 × (1 000 g + 500 ml × 3 000 ÷ 450) ÷ 10 + 300 ml × 24 + 3 × 800 + 100 g
  return pg_temp.cerca(pg_temp.n(pg_temp.re(z, 'personal'), 'crc'), 1.4 * (1000 * pg_temp.i3() + 500 * 3000 / 450.0) + 7200 + 2400 + 100 * pg_temp.i3()) and pg_temp.re(z, 'personal')->>'al_menos' = 'true' and pg_temp.re(z, 'personal')->>'anotaciones' = '4'
     -- cortesías de comida = la del PoS (T3) + la 6 + las 4 genéricas
     and pg_temp.cerca(pg_temp.n(pg_temp.re(z, 'cortesia_comida'), 'crc'), 1200 * pg_temp.i3()) and pg_temp.re(z, 'cortesia_comida')->>'al_menos' = 'false' and pg_temp.re(z, 'cortesia_comida')->>'cantidad' = '6'
     -- de bebida = las 2 del PoS (TB) + la 5 + la botella de W; la 8 no se sabe
     and pg_temp.cerca(pg_temp.n(pg_temp.re(z, 'cortesia_bebida'), 'crc'), 2160 + 2160 + 1000) and pg_temp.re(z, 'cortesia_bebida')->>'al_menos' = 'true'
     and z->>'sin_costo' = '2' and z->>'sin_detalle' = '0' and jsonb_array_length(z->'anuladas') = 1 and jsonb_array_length(z->'filas') = 11;
end $f$;
select pg_temp.r('C01 los tres renglones dan igual que la cuenta a mano, con 10 anotaciones', pg_temp.sin_rastro('pg_temp.c01()'));
create function pg_temp.c02() returns boolean language plpgsql as $f$
declare b jsonb; c jsonb; begin perform pg_temp.diez(); b := pg_temp.cp('barra'); c := pg_temp.cp('cocina');
  -- X: 7,5 − 5,8533 vendido − (90 + 90) ml de cortesía − 300 ml del personal. V: 42 − 45 − 3. I3: 8 940 − 8 400 − (200 + 200 + 800) − (1 400 + 100). J: 10 − 9,0667 − 700 ÷ 450
  return pg_temp.cerca(pg_temp.n(pg_temp.g(b, 'X'), 'diferencia'), 7.5 - 4390 / 750.0 - 180 / 750.0 - 300 / 750.0, 0.001) and pg_temp.n(pg_temp.g(b, 'X'), 'personal') = 0.4 and pg_temp.n(pg_temp.g(b, 'X'), 'cortesia') = 0.24 and pg_temp.n(pg_temp.g(b, 'V'), 'diferencia') = -6
     and pg_temp.n(pg_temp.g(c, 'P3'), 'diferencia') = 8940 - 8400 - 1200 - 1500 and pg_temp.cerca(pg_temp.n(pg_temp.g(c, 'J'), 'diferencia'), 10 - 9.0666667 - 700 / 450.0, 0.001)
     and b->'teorico'->'comparados'->'personal' = '{"crc": 9600.00, "al_menos": false}'::jsonb and b->'teorico'->'anotado'->'por_saber' = '{"personal": 1, "cortesia": 1, "genericas": 0, "dias": 6}'::jsonb and b->'teorico'->>'cortesias_sin_detalle' = '0' and pg_temp.g(b, 'W') is null;
end $f$;
select pg_temp.r('C02 RC-14: lo anotado sale de la diferencia, en la unidad de cada producto, y se ve en su columna', pg_temp.sin_rastro('pg_temp.c02()'));
create function pg_temp.c03() returns boolean language plpgsql as $f$
declare b jsonb; c jsonb; begin perform pg_temp.diez(); b := pg_temp.cp('barra')->'teorico'->'costo_area';
  c := pg_temp.cp('cocina')->'teorico'->'costo_area';
  -- Barra es techo (lo aparte tiene fichas sin terminar) y piso (Q sin conteo, SC sin costo, NEG en negativo). A Cocina no le falta ningún conteo
  return pg_temp.n(b->'gasto', 'crc') = 215500 and pg_temp.cerca(pg_temp.n(b->'aparte', 'crc'), 480 * 24 + 3 * 800 + 1000) and pg_temp.cerca(pg_temp.n(b, 'crc'), 215500 - 480 * 24 - 2400 - 1000)
     and b->>'firme' = 'false' and b->>'techo' = 'true' and b->>'piso' = 'true' and b->>'sin_restar' = 'false' and c->>'firme' = 'false' and c->>'techo' = 'true' and c->>'piso' = 'false'
     and pg_temp.cerca(pg_temp.n(c->'aparte', 'crc'), 2700 * pg_temp.i3() + 700 / 450.0 * 3000, 0.5); end $f$;
select pg_temp.r('C03 el costo de cada área, sin lo que se fue aparte (también la botella que ninguna ficha lleva), y nunca firme si algo no se sabe', pg_temp.sin_rastro('pg_temp.c03()'));
create function pg_temp.c04() returns boolean language plpgsql as $f$
declare t jsonb; begin perform pg_temp.diez(); t := pg_temp.ct();
  return pg_temp.n(pg_temp.i(t, 'IX'), 'vendido') = 4390 and pg_temp.n(pg_temp.i(t, 'IX'), 'cortesia') = 180 and pg_temp.n(pg_temp.i(t, 'IX'), 'personal') = 300 and pg_temp.n(pg_temp.i(t, 'IX'), 'total') = 4870
     and t->'coberturas' = pg_temp.cp()->'teorico'->'cobertura' is not null and pg_temp.n(t->'coberturas'->'bebida', 'pct') = 0.9051 and pg_temp.n(t->'coberturas'->'comida', 'pct') = 1; end $f$;
select pg_temp.r('C04 por ingrediente: vendido, cortesía y personal por separado; lo anotado no toca la cobertura de la venta', pg_temp.sin_rastro('pg_temp.c04()'));
create function pg_temp.c05() returns boolean language plpgsql as $f$
declare d jsonb; begin perform pg_temp.diez(); d := pg_temp.cp('cocina', 'CO', 'P3')->'detalle'->'anotado';
  return (select string_agg((x->>'nombre') || ' ' || trim_scale((x->>'cortesia')::numeric) || ' ' || trim_scale((x->>'personal')::numeric), ' · ' order by x->>'nombre') from jsonb_array_elements(d) x) = 'Comida del día A 0 1400 · Ficha Ficticia INC 322 0 100 · Ficha Ficticia T3 322 1000 0'
     and pg_temp.cp('barra', 'CO', 'V')->'detalle'->'anotado'->0->>'nombre' = 'el producto, tal cual' and d::text !~ 'Jef[ae] Fictici'; end $f$;
select pg_temp.r('C05 de dónde sale: qué se anotó y cuánto pide de ese producto, sin nombres de personas (RC-13)', pg_temp.sin_rastro('pg_temp.c05()'));

-- ── D. Una sola vez ──
create function pg_temp.cort(p_uds numeric, p_dia date default pg_temp.h(), p_cod text default 'CORT') returns text language plpgsql as $f$ begin
  perform pg_temp.vender(p_dia, p_cod, p_uds, 0, '20:00', 'C', 17);
  return (select t.numero_factura from public.pos_ndf_tickets t join public.pos_ndf_ticket_lines l on l.ticket_id = t.id where l.codigo_producto = p_cod and t.local = 'p322a' order by substr(t.numero_factura, 6)::int desc limit 1); end $f$;
create function pg_temp.fue(p_fac text, p_ficha text, p_area text default 'cocina', p_cod text default 'CORT', p_ts timestamptz default now()) returns jsonb language sql as $f$ select pg_temp.an(p_area, jsonb_build_object('motivo', 'cortesia', 'receta_id', pg_temp.k(p_ficha), 'factura', p_fac, 'codigo', p_cod), p_ts) $f$;
create function pg_temp.d01() returns boolean language plpgsql as $f$      -- caso 7
declare f text := pg_temp.cort(3); a jsonb := pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1); z jsonb; begin
  if a->>'sin_detalle' <> '3' or pg_temp.re(a, 'cortesia_bebida')->>'anotaciones' <> '0' or pg_temp.re(a, 'cortesia_comida')->>'anotaciones' <> '0' or a->>'sin_costo' <> '0' or a->'filas'->0->>'crc' is not null then return false; end if;
  if not pg_temp.ok(pg_temp.fue(f, 'TB', 'barra')) then return false; end if;
  z := pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1);
  return z->>'sin_detalle' = '0' and pg_temp.n(pg_temp.re(z, 'cortesia_bebida'), 'crc') = 3 * 1080 and pg_temp.re(z, 'cortesia_comida')->>'anotaciones' = '0' and jsonb_array_length(z->'filas') = 1; end $f$;
select pg_temp.r('D01 caso 7: la genérica no tiene costo hasta que alguien dice qué fue; después cuenta una sola vez, en su renglón', pg_temp.sin_rastro('pg_temp.d01()'));
create function pg_temp.d02() returns boolean language plpgsql as $f$
declare f text := pg_temp.cort(1); b boolean; begin
  b := pg_temp.ok(pg_temp.fue(f, 'TB', 'barra')) and pg_temp.er(pg_temp.fue(f, 'T3'), 'P0001', 'alguien ya dijo') and pg_temp.er(pg_temp.fue(f, 'TB', 'barra'), 'P0001', 'alguien ya dijo');
  return b and (select count(*) = 1 from public.inv_consumo_fuera_venta); end $f$;
select pg_temp.r('D02 la misma línea genérica no se detalla dos veces', pg_temp.sin_rastro('pg_temp.d02()'));
create function pg_temp.d03() returns boolean language plpgsql as $f$
declare f text := pg_temp.cort(1); begin perform pg_temp.fue(f, 'TB', 'barra');
  begin insert into public.inv_consumo_fuera_venta (id, location_id, area, dia, motivo, receta_id, cantidad, unidad, pos_factura, pos_codigo, anotada_en, momento, perfil_id) values (gen_random_uuid(), 'p322a', 'cocina', pg_temp.h(), 'cortesia', pg_temp.k('T3'), 1, 'porcion', f, 'CORT', now(), now(), pg_temp.k('OW')); return false;
  exception when unique_violation then return true; end; end $f$;
select pg_temp.r('D03 … ni aunque entren a la vez desde dos aparatos (índice único)', pg_temp.sin_rastro('pg_temp.d03()'));
create function pg_temp.d04() returns boolean language plpgsql as $f$      -- la ingesta borra las líneas y las pone de nuevo; después cambian las unidades; después se anula la factura
declare f text := pg_temp.cort(1); t uuid; z jsonb; begin perform pg_temp.fue(f, 'TB', 'barra');
  select id into t from public.pos_ndf_tickets where numero_factura = f and local = 'p322a';
  delete from public.pos_ndf_ticket_lines where ticket_id = t; insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia) values (t, 'CORT', 'VENTA', 2, 0, 17);
  z := pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1); if z->>'sin_detalle' <> '0' or pg_temp.n(pg_temp.re(z, 'cortesia_bebida'), 'crc') <> 2160 then return false; end if;
  update public.pos_ndf_tickets set estado = 'X' where id = t; z := pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1); return pg_temp.re(z, 'cortesia_bebida')->>'anotaciones' = '0'; end $f$;
select pg_temp.r('D04 el detalle sobrevive a que la ingesta reponga las líneas, sigue a las unidades del PoS y se cae si la factura se anula', pg_temp.sin_rastro('pg_temp.d04()'));
create function pg_temp.d05() returns boolean language plpgsql as $f$
declare f text := pg_temp.cort(1); v uuid := gen_random_uuid(); begin
  perform pg_temp.an('barra', jsonb_build_object('motivo', 'cortesia', 'receta_id', pg_temp.k('TB'), 'factura', f, 'codigo', 'CORT'), now(), 'TAB', null, v), pg_temp.anular('barra', v);
  return pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1)->>'sin_detalle' = '1' and pg_temp.ok(pg_temp.fue(f, 'T3')) and pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1)->>'sin_detalle' = '0'; end $f$;
select pg_temp.r('D05 un detalle anulado la devuelve a «sin detalle», y se puede decir de nuevo', pg_temp.sin_rastro('pg_temp.d05()'));
create function pg_temp.d06() returns boolean language plpgsql as $f$
declare v text := pg_temp.cort(1, pg_temp.h() - 16); n text := pg_temp.cort(1, pg_temp.h() - 13); j jsonb := pg_temp.je(); b boolean; begin
  b := pg_temp.er(pg_temp.fue(v, 'T3'), 'P0001', '14 días') and pg_temp.er(pg_temp.fue('F-no-existe', 'T3'), 'P0001') and not exists (select 1 from jsonb_array_elements(j->'sin_detalle') x where x->>'factura' = v) and exists (select 1 from jsonb_array_elements(j->'sin_detalle') x where x->>'factura' = n)
     and pg_temp.ok(pg_temp.fue(n, 'T3'));
  return b and (select dia = pg_temp.h() - 13 from public.inv_consumo_fuera_venta); end $f$;
select pg_temp.r('D06 «Decir qué fue» se ofrece por 14 días; el detalle va al día de la cortesía', pg_temp.sin_rastro('pg_temp.d06()'));
create function pg_temp.d07() returns boolean language plpgsql as $f$      -- caso 31
declare z jsonb; v date := pg_temp.a() + 5; begin
  if not pg_temp.ok(pg_temp.an('barra', pg_temp.fi('cortesia', 'TB', 2, 'invitacion'), pg_temp.ts(v, '21:00'))) or not pg_temp.ok(pg_temp.an('barra', pg_temp.fi('cortesia', 'TA', 1, 'invitacion'), pg_temp.ts(v, '21:00'))) then return false; end if;
  z := pg_temp.co();
  return (select string_agg((x->>'fuente') || right(x->>'nombre', 6) || (x->>'repetido'), ' ' order by x->>'fuente', x->>'nombre') from jsonb_array_elements(z->'filas') x where x->>'dia' = v::text) = 'appTA 322false appTB 322true posT3 322false posTB 322true' and pg_temp.n(pg_temp.re(z, 'cortesia_bebida'), 'crc') = 2160 + 2160 + 1200; end $f$;
select pg_temp.r('D07 caso 31: el mismo plato el mismo día por el PoS y por la app: avisa en los dos, no anula ninguno', pg_temp.sin_rastro('pg_temp.d07()'));
create function pg_temp.d08() returns boolean language plpgsql as $f$      -- caso 33
declare z jsonb; begin perform pg_temp.an('barra', pg_temp.fi('personal', 'TA', 6), pg_temp.dd()); z := pg_temp.co(); return pg_temp.n(pg_temp.re(z, 'personal'), 'crc') = 7200 and pg_temp.n(pg_temp.re(z, 'cortesia_bebida'), 'crc') = 2160; end $f$;
select pg_temp.r('D08 caso 33: 6 tragos del personal van a comida del personal, no a cortesías', pg_temp.sin_rastro('pg_temp.d08()'));
create function pg_temp.d09() returns boolean language plpgsql as $f$      -- caso 32
declare z jsonb; begin perform pg_temp.an('cocina', pg_temp.fi('personal', 'INC', 1), pg_temp.dd()); z := pg_temp.co();
  return pg_temp.cerca(pg_temp.n(pg_temp.re(z, 'personal'), 'crc'), 100 * pg_temp.i3()) and pg_temp.re(z, 'personal')->>'al_menos' = 'true' and z->>'sin_costo' = '1' and pg_temp.n(pg_temp.g(pg_temp.cp('cocina'), 'P3'), 'personal') = 100
     and (select x->>'estado' = 'al_menos' and x->'faltan'->0->>'tipo' = 'ingrediente_sin_producto' from jsonb_array_elements(z->'filas') x where x->>'fuente' = 'app'); end $f$;
select pg_temp.r('D09 caso 32: ficha incompleta: cuenta lo que sabe, dice «al menos» y suma a «sin costo todavía»', pg_temp.sin_rastro('pg_temp.d09()'));
create function pg_temp.d10() returns boolean language plpgsql as $f$      -- caso 34
declare v date := (date_trunc('month', pg_temp.h()) - interval '1 day')::date; z jsonb; begin
  if not pg_temp.ok(pg_temp.ge('MA', 'cocina', pg_temp.fi('personal', 'CD', 5) || jsonb_build_object('dia', v))) or not pg_temp.ok(pg_temp.ge('MA', 'cocina', pg_temp.fi('personal', 'CD', 6))) then return false; end if;
  z := pg_temp.co('CO', v, pg_temp.h() + 1); return (select string_agg((x->>'cantidad') || (x->>'tarde') || coalesce(x->>'quien', '?'), ' ' order by x->>'cantidad') from jsonb_array_elements(z->'filas') x where x->>'fuente' = 'app') = '5trueFicticio MA 6falseFicticio MA'; end $f$;
select pg_temp.r('D10 caso 34: lo que se anota cuando su mes ya terminó sale marcado, con quién lo anotó', pg_temp.sin_rastro('pg_temp.d10()'));
create function pg_temp.d11() returns boolean language plpgsql as $f$
declare z jsonb; begin
  if pg_temp.co()->'empezo' <> 'null'::jsonb or pg_temp.co()->'dias_sin_personal' <> '[]'::jsonb then return false; end if;
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 5), pg_temp.dd()), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 5), pg_temp.ts(pg_temp.a() + 4, '13:00')), pg_temp.an('cocina', pg_temp.fi('cortesia', 'T3', 1, 'error'), pg_temp.ts(pg_temp.a() + 5, '13:00'));
  z := pg_temp.co(); return z->>'empezo' = (pg_temp.a() + 2)::text and z->'dias_sin_personal' = jsonb_build_array(pg_temp.a() + 3, pg_temp.a() + 5, pg_temp.a() + 6); end $f$;
select pg_temp.r('D11 días con venta y sin comida del personal, desde que se empezó a anotar; una cortesía no la reemplaza', pg_temp.sin_rastro('pg_temp.d11()'), pg_temp.co()::text);
create function pg_temp.d12() returns boolean language plpgsql as $f$      -- un producto que hoy se cuenta en otra unidad: no se convierte sola
declare z jsonb; begin perform pg_temp.an('barra', pg_temp.pr('personal', 'V', 3, 'ud'), pg_temp.dd());
  if pg_temp.n(pg_temp.g(pg_temp.cp(), 'V'), 'personal') <> 3 then return false; end if;
  update public.inv_productos set unidad = 'paquete' where id = pg_temp.k('V'); z := pg_temp.co();
  return pg_temp.re(z, 'personal')->>'crc' is null and z->>'sin_costo' = '1' and pg_temp.n(pg_temp.g(pg_temp.cp(), 'V'), 'personal') = 0 and pg_temp.cp()->'teorico'->'anotado'->'por_saber'->>'personal' = '1'; end $f$;
select pg_temp.r('D12 si el producto cambió de unidad, lo de antes queda sin costo y a la vista', pg_temp.sin_rastro('pg_temp.d12()'));
create function pg_temp.d13() returns boolean language plpgsql as $f$      -- el costo es el del día de la anotación
declare z jsonb; begin perform pg_temp.compra('V', pg_temp.h(), 33, 2400); perform pg_temp.an('barra', pg_temp.pr('personal', 'V', 1, 'ud'), pg_temp.dd()), pg_temp.an('barra', pg_temp.fi('personal', 'BV', 1), pg_temp.dd());
  z := pg_temp.co(); return pg_temp.n(pg_temp.re(z, 'personal'), 'crc') = 1600; end $f$;
select pg_temp.r('D13 el costo es el de ese día: una compra cara de hoy no cambia lo de la semana pasada', pg_temp.sin_rastro('pg_temp.d13()'));
create function pg_temp.d14() returns boolean language plpgsql as $f$      -- dos versiones: cada anotación con la que valía su día
begin perform pg_temp.v2(4); perform pg_temp.an('barra', pg_temp.fi('personal', 'TA', 1), pg_temp.dd()), pg_temp.an('barra', pg_temp.fi('personal', 'TA', 1), pg_temp.ts(pg_temp.a() + 5, '13:00'));
  return pg_temp.n(pg_temp.re(pg_temp.co(), 'personal'), 'crc') = (50 + 80) * 24 and pg_temp.n(pg_temp.i(pg_temp.ct(), 'IX'), 'personal') = 130; end $f$;
select pg_temp.r('D14 cada anotación, con la ficha que valía ese día', pg_temp.sin_rastro('pg_temp.d14()'));
create function pg_temp.d15() returns boolean language plpgsql as $f$ declare j jsonb; begin
  perform pg_temp.vender(pg_temp.h(), 'T3', 2, 0, '20:00'), pg_temp.vender(pg_temp.h(), 'TB', 1, 0, '20:00'), pg_temp.vender(pg_temp.h(), 'PER', 9, 0, '20:00'), pg_temp.vender(pg_temp.h(), 'T3', 5, 500, '20:00');
  j := pg_temp.je()->'pos'; return jsonb_array_length(j) = 1 and j->0->>'nombre' = 'Ficha Ficticia T3 322' and j->0->>'cantidad' = '2' and pg_temp.je('barra')->'pos'->0->>'nombre' = 'Ficha Ficticia TB 322'; end $f$;
select pg_temp.r('D15 «Anotado hoy» muestra lo que el PoS ya marcó en ₡0 del área; ni lo cobrado, ni lo que no gasta producto', pg_temp.sin_rastro('pg_temp.d15()'));
create function pg_temp.igual(p_l text, p_f date) returns text language sql as $f$      -- mi costo por ficha contra inv_receta_costos (309 + 312 + 321), una por una
  with a as (select (x->>'receta_id')::uuid as r, (x->>'porciones')::numeric as po, coalesce((x->>'costo')::numeric, (x->>'al_menos')::numeric) as c, x->>'estado' = 'completo' as ok from jsonb_array_elements(pg_temp.c('OW', format('public.inv_receta_costos(%L, %L::date)', p_l, p_f))->'filas') x),
  b as (select * from public._inv_fichas_costo(p_l, (select array_agg(distinct r) from a), (select array_agg(p_f) from (select distinct r from a) q)))
  select count(*) || ' fichas, ' || count(*) filter (where a.ok <> b.completo or abs(coalesce(a.c, 0) - round(coalesce(b.costo * a.po, 0), 2)) > 0.01) || ' distintas' from a left join b on b.receta_id = a.r $f$;
select pg_temp.r('D16 el costo por ficha es el mismo que muestra «Costos» (309), completas e incompletas, en tres fechas', (select bool_and(x like '% fichas, 0 distintas' and split_part(x, ' ', 1)::int >= 15) from unnest(array[pg_temp.igual('p322a', pg_temp.h()), pg_temp.igual('p322a', pg_temp.a()), pg_temp.igual('p322a', pg_temp.a() - 25)]) x), pg_temp.igual('p322a', pg_temp.h()));
select pg_temp.r('D17 lo de un local no se ve en otro', pg_temp.sin_rastro($q$pg_temp.ok(pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 5), pg_temp.dd())) and pg_temp.co('OW', pg_temp.a(), pg_temp.b(), 'p322b')->'filas' = '[]'::jsonb$q$));
select pg_temp.r('D18 período: al revés, vacío, futuro o de más de 400 días, no', (select bool_and(pg_temp.er(x, '22023')) from unnest(array[pg_temp.co('CO', pg_temp.b(), pg_temp.a()), pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 2), pg_temp.co('CO', pg_temp.h() - 500, pg_temp.h()), pg_temp.co('CO', null, pg_temp.h())]) x));

-- ── F. La regla de la plata (RC-5, RC-12): lo que no se sabe nunca es ₡ 0 ni un total firme, en NINGUNA cifra de la respuesta ──
-- Recorre la respuesta entera: todo objeto con `crc` dice si es «al menos», y un cero va solo si no falta nada. Devuelve lo que está mal.
create function pg_temp.cifras(p jsonb, p_marca text default 'al_menos') returns table (camino text, crc numeric, falta boolean, mal text) language sql as $f$
  with recursive z(camino, v) as (select '$', p union all select z.camino || '.' || e.k, e.v from z cross join lateral (select key as k, value as v from jsonb_each(case when jsonb_typeof(z.v) = 'object' then z.v else '{}' end)
      union all select (n - 1)::text, value from jsonb_array_elements(case when jsonb_typeof(z.v) = 'array' then z.v else '[]' end) with ordinality a(value, n)) e)
  select z.camino, (z.v->>'crc')::numeric, (z.v->>p_marca)::boolean, case when not z.v ? p_marca then 'no dice si falta' when round((z.v->>'crc')::numeric) = 0 and (z.v->>p_marca)::boolean then 'un ₡ 0 de algo que no se sabe' when z.v->>'crc' is null and not (z.v->>p_marca)::boolean then 'sin monto y firme'
         when z.v ? 'estado' and (z.v->>'estado' = 'completo') = (z.v->>p_marca)::boolean then 'el estado dice otra cosa' end
    from z where jsonb_typeof(z.v) = 'object' and z.v ? 'crc'
  union all select z.camino || '.' || k, null, null, 'plata fuera de la regla' from z cross join lateral jsonb_object_keys(case when jsonb_typeof(z.v) = 'object' then z.v else '{}' end) k where k <> 'crc' and k ~ 'crc|costo_|monto' and k <> 'costo_area' and k <> 'sin_costo' $f$;
-- p_fp y p_fc: ¿falta saber algo de lo del personal? ¿de las cortesías? Todos los totales que lo juntan tienen que decirlo, y los que no, no
-- `p_aca`: lo mismo, por área (`pb`, `cb`, `pc`, `cc`). Lo de la otra solo toca los productos que usan las dos
create function pg_temp.regla(p_fp boolean, p_fc boolean, p_aca text) returns text language plpgsql as $f$
declare z jsonb := pg_temp.co(); t jsonb; g jsonb; ar text; v_mal text := ''; ap boolean; ac boolean; begin
  v_mal := v_mal || coalesce((select string_agg('costo ' || c.camino || ': ' || c.mal, ' · ') from pg_temp.cifras(z) c where c.mal is not null), '');
  if (pg_temp.re(z, 'personal')->>'al_menos')::boolean <> p_fp then v_mal := v_mal || ' personal'; end if;
  if (pg_temp.re(z, 'cortesia_comida')->>'al_menos')::boolean and not p_fc then v_mal := v_mal || ' comida de más'; end if;
  if p_fc and not ((pg_temp.re(z, 'cortesia_comida')->>'al_menos')::boolean or (pg_temp.re(z, 'cortesia_bebida')->>'al_menos')::boolean) then v_mal := v_mal || ' cortesías'; end if;
  foreach ar in array array['barra', 'cocina'] loop
    t := pg_temp.cp(ar); g := t->'grupos'; t := t->'teorico'; ap := p_aca like '%p' || left(ar, 1) || '%'; ac := p_aca like '%c' || left(ar, 1) || '%';
    v_mal := v_mal || coalesce((select string_agg(ar || ' ' || c.camino || ': ' || c.mal, ' · ') from pg_temp.cifras(jsonb_build_object('g', t->'costo_area'->'gasto', 'a', t->'costo_area'->'aparte', 'p', t->'comparados'->'personal', 'k', t->'comparados'->'cortesia')) c where c.mal is not null), '');
    if (t->'comparados'->'personal'->>'al_menos')::boolean <> ap or (t->'comparados'->'cortesia'->>'al_menos')::boolean <> ac then v_mal := v_mal || ' ' || ar || ' comparados'; end if;
    if (t->'costo_area'->>'techo')::boolean <> (p_fp or p_fc) or (t->'costo_area'->>'piso')::boolean <> (ar = 'barra') or (t->'costo_area'->>'firme')::boolean <> (ar = 'cocina' and not p_fp and not p_fc) then v_mal := v_mal || ' ' || ar || ' costo del área'; end if;
    if ar = 'cocina' and exists (select 1 from jsonb_array_elements(g) x where (x->>'parcial')::boolean <> (ap or ac)) then v_mal := v_mal || ' de más'; end if;
    if p_fc and ((t->'cortesias'->'comida'->>'incompleto')::boolean and (t->'cortesias'->'bebida'->>'incompleto')::boolean) is not true then v_mal := v_mal || ' ' || ar || ' cortesías de la 322'; end if;
  end loop;
  return nullif(v_mal, ''); end $f$;
create function pg_temp.cort_f() returns text language sql as $f$ select t.numero_factura from public.pos_ndf_tickets t join public.pos_ndf_ticket_lines l on l.ticket_id = t.id where l.codigo_producto = 'CORT' and t.local = 'p322a' $f$;
create function pg_temp.todos() returns void language plpgsql as $f$ begin      -- la comida de los 7 días, completa
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 2), pg_temp.ts(pg_temp.a() + d, '13:00')) from generate_series(0, 6) d; end $f$;
-- una factura con su total y sus medios de pago; la línea lleva su precio
create function pg_temp.fact(p_dia date, p_cod text, p_uds numeric, p_monto numeric, p_total numeric default 0, p_pagos jsonb default '{}', p_estado text default 'C') returns text language plpgsql as $f$
declare v text; begin
  perform pg_temp.vender(p_dia, p_cod, p_uds, p_monto, '20:00', p_estado);
  v := 'F322-' || currval('pg_temp.fac');
  update public.pos_ndf_tickets set total_crc = p_total, efectivo_crc = (p_pagos->>'efectivo_crc')::numeric, tarjeta_crc = (p_pagos->>'tarjeta_crc')::numeric, electronico_crc = (p_pagos->>'electronico_crc')::numeric, deposito_crc = (p_pagos->>'deposito_crc')::numeric,
    cheque_crc = (p_pagos->>'cheque_crc')::numeric, cxc_crc = (p_pagos->>'cxc_crc')::numeric, dolares_efectivo = (p_pagos->>'dolares_efectivo')::numeric, dolares_tarjeta = (p_pagos->>'dolares_tarjeta')::numeric where numero_factura = v and local = 'p322a';
  return v; end $f$;
-- ligar el código genérico, por la función de siempre
create function pg_temp.liga(p_ficha text, p_desde date default pg_temp.a(), p_porc numeric default 1) returns boolean language plpgsql as $f$ begin
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) values ('p322a', 'CORT', 'CORTESIA FICTICIA', 17, pg_temp.h() - 60, pg_temp.h()) on conflict do nothing;
  return (pg_temp.pos('CORT', p_ficha, p_porc, p_desde)->>'ligados')::int = 1; end $f$;
create function pg_temp.escena(p text) returns void language plpgsql as $f$ begin
  if p like 'todo%' then perform pg_temp.todos(), pg_temp.fue(pg_temp.cort_f(), 'T3'); end if;
  if p = 'agua' then perform pg_temp.pub('AG', 'IAG 1000 ml, ISP 500 g', 14); perform pg_temp.an('cocina', pg_temp.fi('personal', 'AG', 14), pg_temp.dd());
  elsif p = 'todo + agua' then perform pg_temp.pub('AG', 'IAG 1000 ml, ISP 500 g', 14); perform pg_temp.an('cocina', pg_temp.fi('cortesia', 'AG', 14, 'error'), pg_temp.dd());
  elsif p = 'todo + unidad' then perform pg_temp.an('barra', pg_temp.pr('personal', 'V', 300, 'ud'), pg_temp.dd()); perform pg_temp.cambia_unidad();
  elsif p = 'todo + sin publicar' then perform pg_temp.an('cocina', pg_temp.fi('cortesia', 'AG', 1, 'error'), pg_temp.dd());
  elsif p = 'todo + incompleta' then perform pg_temp.an('cocina', pg_temp.fi('personal', 'INC', 1), pg_temp.dd());
  elsif p = 'todo + genérica' then perform pg_temp.cort(1, pg_temp.a() + 3, 'CORT2');
  elsif p = 'todo + PoS incompleto' then perform pg_temp.vender(pg_temp.a() + 3, 'INC', 1, 0);
  elsif p = 'todo + PoS sin ligar' then perform pg_temp.vender(pg_temp.a() + 3, 'SD', 1, 0);
  elsif p = 'todo + sin cobrar' then perform pg_temp.fact(pg_temp.a() + 3, 'T3', 3, 300);
  elsif p = 'todo + sin cobrar incompleta' then perform pg_temp.fact(pg_temp.a() + 3, 'INC', 1, 100);
  elsif p = 'todo + ligada' then perform pg_temp.liga('T3'); perform pg_temp.cort(1, pg_temp.a() + 3);
  elsif p = 'todo + ligada sin publicar' then perform pg_temp.liga('AG'); perform pg_temp.cort(1, pg_temp.a() + 3);
  elsif p = 'todo + diez' then perform pg_temp.diez(false); end if; end $f$;
-- 1: el producto que cambió de unidad, anotado el mismo día en la vieja y en la nueva
create function pg_temp.cambia_unidad() returns void language plpgsql as $f$ begin
  update public.inv_productos set unidad = 'paquete' where id = pg_temp.k('V'); perform pg_temp.an('barra', pg_temp.pr('personal', 'V', 1, 'paquete'), pg_temp.dd()); end $f$;
create function pg_temp.f01() returns boolean language plpgsql as $f$
declare z jsonb; begin perform pg_temp.an('barra', pg_temp.pr('personal', 'V', 3, 'ud'), pg_temp.dd()); perform pg_temp.cambia_unidad(); z := pg_temp.co();
  return (select string_agg((x->>'cantidad') || ':' || coalesce(x->>'crc', 'no se sabe') || ':' || (x->>'estado'), ' ' order by x->>'cantidad') from jsonb_array_elements(z->'filas') x where x->>'fuente' = 'app') = '1:800.00:completo 3:no se sabe:sin_costo' and pg_temp.re(z, 'personal')->>'al_menos' = 'true' and pg_temp.n(pg_temp.re(z, 'personal'), 'crc') = 800; end $f$;
select pg_temp.r('F01 un producto anotado el mismo día en la unidad vieja y en la nueva: la vieja no se cobra al precio de la nueva', pg_temp.sin_rastro('pg_temp.f01()'));
create function pg_temp.f02() returns boolean language plpgsql as $f$
declare z jsonb; begin perform pg_temp.escena('agua'); z := pg_temp.co();
  return (select x->>'estado' = 'sin_costo' and x->'crc' = 'null'::jsonb from jsonb_array_elements(z->'filas') x where x->>'fuente' = 'app') and pg_temp.re(z, 'personal') @> '{"crc": null, "al_menos": true}'; end $f$;
select pg_temp.r('F02 una ficha que solo sabe el costo del agua: sin costo, nunca ₡ 0', pg_temp.sin_rastro('pg_temp.f02()'));
create temp table _esc (e text, fp boolean, fc boolean, aca text) on commit drop;
insert into _esc values ('nada', true, true, 'pc cb cc'), ('agua', true, true, 'pc cb cc'), ('todo', false, false, ''), ('todo + agua', false, true, 'cc'), ('todo + unidad', true, false, 'pb'), ('todo + sin publicar', false, true, 'cc'), ('todo + incompleta', true, false, 'pc'), ('todo + genérica', false, true, 'cb cc'),
  ('todo + PoS incompleto', false, true, 'cc'), ('todo + PoS sin ligar', false, true, 'cb'), ('todo + diez', true, true, 'pc cb'),
  ('todo + sin cobrar', false, false, ''), ('todo + sin cobrar incompleta', false, true, 'cc'), ('todo + ligada', false, false, ''), ('todo + ligada sin publicar', false, true, 'cc');
create function pg_temp.f03(p text) returns boolean language plpgsql as $f$
declare v text; q record; begin select * into q from _esc where e = p; perform pg_temp.escena(p); v := pg_temp.regla(q.fp, q.fc, q.aca); if v is not null then raise notice 'F03 %: %', p, v; end if; return v is null; end $f$;
create function pg_temp.f03t() returns boolean language sql as $f$ select bool_and(pg_temp.sin_rastro(format('pg_temp.f03(%L)', e))) from _esc $f$;
select pg_temp.r('F03 ' || e || ': cada cifra de las dos respuestas dice si le falta algo, y ninguna es un ₡ 0 inventado', pg_temp.sin_rastro(format('pg_temp.f03(%L)', e))) from _esc;

-- ── G. Dos tablets, y anoche ──
create function pg_temp.g01() returns boolean language plpgsql as $f$
declare z jsonb; t timestamptz := pg_temp.ts(public._inv_fuera_venta_dia(now()) - 1, '13:00'); begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), t, 'TAB'), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 12), t + interval '20 min', 'TTA'),      -- la misma comida, desde dos tablets
    pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 10), t + interval '7 hours', 'TTA'), pg_temp.an('cocina', pg_temp.fi('cortesia', 'CD', 1, 'error'), t, 'TTA'),      -- otro turno; otro motivo
    pg_temp.an('cocina', pg_temp.fi('personal', 'T3', 1), t, 'TAB'), pg_temp.an('cocina', pg_temp.fi('personal', 'T3', 1), t, 'TAB');      -- dos veces la misma tablet: ya le preguntó
  z := pg_temp.co('CO', t::date, pg_temp.h() + 1);
  return (select string_agg((x->>'cantidad') || right(x->>'nombre', 5) || (x->>'repetido_app'), ' ' order by (x->>'cantidad')::numeric, x->>'nombre') from jsonb_array_elements(z->'filas') x where x->>'fuente' = 'app') = '1día Afalse 13 322false 13 322false 10día Afalse 12día Atrue 14día Atrue'
     and (select count(*) = 2 from jsonb_array_elements(pg_temp.je()->'anotado') x where (x->>'repetida')::boolean); end $f$;
select pg_temp.r('G01 la misma comida del mismo turno y área desde dos tablets: avisa en gerencia y en la tablet; otro turno, otro motivo o la misma tablet, no', pg_temp.sin_rastro('pg_temp.g01()'));
create function pg_temp.g02() returns boolean language plpgsql as $f$      -- se anula una y el aviso se va
declare a uuid := gen_random_uuid(); begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), now(), 'TAB', null, a), pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), now(), 'TTA'); perform pg_temp.anular('cocina', a);
  return not exists (select 1 from jsonb_array_elements(pg_temp.je()->'anotado') x where (x->>'repetida')::boolean) and not exists (select 1 from jsonb_array_elements(pg_temp.co('CO', pg_temp.h() - 1, pg_temp.h() + 1)->'filas') x where (x->>'repetido_app')::boolean); end $f$;
select pg_temp.r('G02 anulada una, el aviso se va', pg_temp.sin_rastro('pg_temp.g02()'));
create function pg_temp.g03() returns boolean language plpgsql as $f$      -- a las 9 de la mañana de A+7 = B: es de la noche de A+6, adentro del período
declare t timestamptz := pg_temp.ts(pg_temp.b(), '09:00'); v uuid := gen_random_uuid(); a jsonb; b jsonb; begin
  a := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14) || '{"anoche": true}', t, 'TAB', null, v); b := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14) || '{"anoche": true}', t, 'TAB', null, v);
  return pg_temp.ok(a) and b->>'repetida' = 'true' and (select dia = pg_temp.b() - 1 and turno = 'noche' and momento = t from public.inv_consumo_fuera_venta) and pg_temp.n(pg_temp.g(pg_temp.cp('cocina'), 'P3'), 'personal') = 1400; end $f$;
select pg_temp.r('G03 «es de anoche»: va a la noche anterior y al período que se cierra con el conteo de esa mañana', pg_temp.sin_rastro('pg_temp.g03()'));
create function pg_temp.g04() returns boolean language plpgsql as $f$      -- corregirlo después: una sola fila viva; repetir no anula dos veces
declare v_hoy date := public._inv_fuera_venta_dia(now()); a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); f jsonb; begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), now(), 'TAB', null, a); f := pg_temp.fi('personal', 'CD', 14) || jsonb_build_object('anoche', true, 'corrige', a);
  if not pg_temp.ok(pg_temp.an('cocina', f, now(), 'TAB', null, b)) or pg_temp.an('cocina', f, now(), 'TAB', null, b)->>'repetida' <> 'true' then return false; end if;
  return (select string_agg((id = b) || ':' || (v_hoy - dia) || ':' || (anulada_en is null), ' ' order by id = b) from public.inv_consumo_fuera_venta) = 'false:0:false true:1:true' and pg_temp.je()->'ultima'->>'dia' = (v_hoy - 1)::text; end $f$;
select pg_temp.r('G04 corregir lo ya anotado: queda una sola viva, de anoche, y la otra anulada con quién', pg_temp.sin_rastro('pg_temp.g04()'));
create function pg_temp.g05() returns boolean language plpgsql as $f$      -- si la de antes no se puede anular, no entra la nueva
declare v uuid := gen_random_uuid(); x jsonb; begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), now() - interval '3 days', 'TAB', null, v);
  x := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14) || jsonb_build_object('anoche', true, 'corrige', v)); if not pg_temp.er(x, 'P0001', 'encargado') then return false; end if;
  x := pg_temp.an('barra', pg_temp.fi('personal', 'TA', 1) || jsonb_build_object('corrige', v)); if not pg_temp.er(x, '22023') then return false; end if;
  perform pg_temp.anular('cocina', v, 'MA'); x := pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14) || jsonb_build_object('corrige', v)); if not pg_temp.er(x, 'P0001', 'ya estaba anulada') then return false; end if;
  return (select count(*) = 1 from public.inv_consumo_fuera_venta); end $f$;
select pg_temp.r('G05 corregir fuera de plazo, de la otra área o algo ya anulado: no entra ninguna', pg_temp.sin_rastro('pg_temp.g05()'));

-- ── H. Ronda 3: facturas sin cobrar, códigos ligados, «no hubo comida» y lo que no se sabe ──
create function pg_temp.v3() returns text language sql as $f$      -- de I3: vendido · cortesía; y el renglón de comida con sus facturas sin cobrar
  select trim_scale(pg_temp.n(pg_temp.i(t, 'I3'), 'vendido')) || '·' || trim_scale(pg_temp.n(pg_temp.i(t, 'I3'), 'cortesia')) || '·' || (z->>'facturas_sin_cobrar') || '·' || trim_scale(pg_temp.n(pg_temp.re(z, 'cortesia_comida'), 'cantidad')) from (select pg_temp.ct() as t, pg_temp.co() as z) q $f$;
create function pg_temp.h01() returns boolean language plpgsql as $f$
declare d date := pg_temp.a() + 3; f text; v text[] := '{}'; p text; begin
  v := v || pg_temp.v3();                                                                              -- 8 400 vendidos, 200 de cortesía
  f := pg_temp.fact(d, 'T3', 3, 300); v := v || pg_temp.v3();                                          -- sin cobrar: 600 g de cortesía
  update public.pos_ndf_tickets set total_crc = 300, tarjeta_crc = 300 where numero_factura = f; v := v || pg_temp.v3();      -- se cobró después: es venta
  update public.pos_ndf_tickets set total_crc = 0, tarjeta_crc = 0, estado = 'X' where numero_factura = f; v := v || pg_temp.v3();      -- anulada: ni venta ni cortesía
  if v <> array['8400·200·0·1', '8400·800·1·4', '9000·200·0·1', '8400·200·0·1'] then raise notice 'H01 %', v; return false; end if;
  foreach p in array array['efectivo_crc', 'tarjeta_crc', 'electronico_crc', 'deposito_crc', 'cheque_crc', 'cxc_crc', 'dolares_efectivo', 'dolares_tarjeta'] loop      -- con cualquier medio de pago, o a cuenta: venta
    f := pg_temp.fact(d, 'T3', 1, 100, 0, jsonb_build_object(p, 50)); end loop;
  if pg_temp.v3() <> '10000·200·0·1' then raise notice 'H01b %', pg_temp.v3(); return false; end if;
  perform pg_temp.fact(d, 'T3', 1, 100, 50, '{"efectivo_crc": 50}'), pg_temp.fact(d, 'T3', 1, 100, 50), pg_temp.fact(d, 'T3', 1, 100, null);      -- pagada a medias (también si no vino el medio de pago); sin total
  return pg_temp.v3() = '10600·200·0·1'; end $f$;
select pg_temp.r('H01 una factura sin cobrar es cortesía; a medias, a cuenta, con cualquier medio de pago o sin total, venta; anulada, nada; cobrada después, vuelve a venta', pg_temp.sin_rastro('pg_temp.h01()'));
create function pg_temp.h02() returns boolean language plpgsql as $f$
declare f text := pg_temp.fact(pg_temp.a() + 3, 'T3', 3, 300, 300); a jsonb := pg_temp.cp('cocina'); b jsonb; ca jsonb := pg_temp.ct()->'coberturas'; begin
  update public.pos_ndf_tickets set total_crc = 0 where numero_factura = f; b := pg_temp.cp('cocina');
  return pg_temp.ct()->'coberturas' = ca and pg_temp.n(pg_temp.g(a, 'P3'), 'diferencia') = pg_temp.n(pg_temp.g(b, 'P3'), 'diferencia') and pg_temp.n(pg_temp.g(b, 'P3'), 'cortesia') - pg_temp.n(pg_temp.g(a, 'P3'), 'cortesia') = 600
     and pg_temp.cerca(pg_temp.n(a->'teorico'->'costo_area', 'crc') - pg_temp.n(b->'teorico'->'costo_area', 'crc'), 600 * pg_temp.i3())
     and (select x->>'factura' = f and x->>'sin_cobro' = 'true' and pg_temp.cerca(pg_temp.n(x, 'crc'), 600 * pg_temp.i3()) from jsonb_array_elements(pg_temp.co()->'filas') x where x->>'dia' = (pg_temp.a() + 3)::text)
     and (select count(*) = 0 from jsonb_array_elements(pg_temp.co()->'filas') x where x->>'fuente' = 'pos' and x->>'sin_cobro' = 'false' and x->>'factura' is not null); end $f$;
select pg_temp.r('H02 su costo sale del área y va a cortesías, por lo que cuesta; la diferencia y la cobertura no cambian; gerencia la ve marcada, con su número', pg_temp.sin_rastro('pg_temp.h02()'));
create function pg_temp.h03() returns boolean language plpgsql as $f$      -- en la misma factura: personas, lo que no gasta, la familia del personal, y un genérico
declare f text := pg_temp.fact(pg_temp.a() + 3, 'T3', 1, 100); t uuid; z jsonb; begin
  select id into t from public.pos_ndf_tickets where numero_factura = f;
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia, es_pax) values (t, 'PAX', 'PERSONAS', 4, 0, 19, true), (t, 'PER', 'VENTA', 1, 100, 5, false), (t, 'PERS', 'VENTA', 1, 100, 6, false), (t, 'CORT', 'VENTA', 1, 0, 17, false), (t, 'GOR', 'VENTA', 1, 900, 30, false);
  z := pg_temp.co(); return (select string_agg((x->>'fuente') || ':' || (x->>'cantidad'), ' ' order by x->>'fuente') from jsonb_array_elements(z->'filas') x where x->>'dia' = (pg_temp.a() + 3)::text) = 'generica:1 pos:1 pos_sin_ficha:1' and z->>'facturas_sin_cobrar' = '1'; end $f$;
select pg_temp.r('H03 de una factura sin cobrar no entran las personas, lo que no gasta producto ni la familia del personal; el genérico, una sola vez', pg_temp.sin_rastro('pg_temp.h03()'));
create function pg_temp.h04() returns boolean language plpgsql as $f$      -- 4 «CORT» el día A+2
declare a jsonb := pg_temp.ct(); b jsonb; z jsonb; begin
  if not pg_temp.liga('T3', pg_temp.a() + 3) then return false; end if;
  if pg_temp.co()->>'sin_detalle' <> '4' or pg_temp.v3() <> '8400·200·0·1' or pg_temp.ct() - 'tramos' <> a - 'tramos' then return false; end if;      -- desde el día siguiente: lo de antes no toma costo, y nada más cambia
  perform pg_temp.cort(1, pg_temp.a() + 3); perform pg_temp.liga('T3', pg_temp.a() + 2, 2); b := pg_temp.ct(); z := pg_temp.co();
  return z->>'sin_detalle' = '0' and pg_temp.n(pg_temp.i(b, 'I3'), 'cortesia') = 200 + 4 * 2 * 200 + 2 * 200 and pg_temp.n(pg_temp.i(b, 'I3'), 'vendido') = 8400 and b->'coberturas' = a->'coberturas'
     and pg_temp.cerca(pg_temp.n(pg_temp.re(z, 'cortesia_comida'), 'crc'), 2200 * pg_temp.i3()) and pg_temp.n(pg_temp.g(pg_temp.cp('cocina'), 'P3'), 'cortesia') = 2200 and pg_temp.cp('cocina')->'teorico'->>'cortesias_sin_detalle' = '0'
     and (select x->>'desde' = (pg_temp.a() + 2)::text and x->>'ficha' = 'Ficha Ficticia T3 322' and x->>'publicada' = 'true' and x->>'cantidad' = '0' from jsonb_array_elements(z->'codigos') x where x->>'codigo' = 'CORT'); end $f$;
select pg_temp.r('H04 un código ligado se suma solo a cortesías desde su fecha, con sus porciones; antes no toma costo; ventas y cobertura no cambian', pg_temp.sin_rastro('pg_temp.h04()'));
create function pg_temp.h05() returns boolean language plpgsql as $f$      -- ligado sin fecha: desde hoy
declare f text; begin if not pg_temp.liga('T3', null) or pg_temp.co()->>'sin_detalle' <> '4' then return false; end if;
  f := pg_temp.cort(1); return pg_temp.co('CO', pg_temp.h(), pg_temp.h() + 1)->>'sin_detalle' = '0' and (select x->>'desde' = pg_temp.h()::text from jsonb_array_elements(pg_temp.co()->'codigos') x where x->>'codigo' = 'CORT'); end $f$;
select pg_temp.r('H05 ligado sin poner fecha: desde el día en que se ligó, nunca para atrás', pg_temp.sin_rastro('pg_temp.h05()'));
create function pg_temp.h06() returns boolean language plpgsql as $f$      -- primero lo dijo alguien (TB, de Barra); después se ligó a T3
declare f text := pg_temp.cort(2, pg_temp.a() + 4); g text; z jsonb; begin
  if not pg_temp.ok(pg_temp.fue(f, 'TB', 'barra')) then return false; end if; perform pg_temp.liga('T3', pg_temp.a() + 3); z := pg_temp.co();
  if (select string_agg((x->>'fuente') || (x->>'cantidad') || right(x->>'nombre', 6), ' ') from jsonb_array_elements(z->'filas') x where x->>'dia' = (pg_temp.a() + 4)::text) <> 'detalle2TB 322' then return false; end if;
  g := pg_temp.cort(1); if not pg_temp.er(pg_temp.fue(g, 'T3'), 'P0001', 'ya cuenta sola') or exists (select 1 from jsonb_array_elements(pg_temp.je()->'sin_detalle') x where x->>'factura' = g) then return false; end if;
  return (select count(*) = 1 from public.inv_consumo_fuera_venta) and (select x->>'cantidad' = '1' from jsonb_array_elements(pg_temp.je()->'pos') x); end $f$;
select pg_temp.r('H06 lo que alguien ya dijo vale y no se cuenta dos veces; una línea ligada no se detalla a mano, y la tablet la muestra como contada', pg_temp.sin_rastro('pg_temp.h06()'));
create function pg_temp.h07() returns boolean language plpgsql as $f$      -- sin ninguna cortesía en el período, ligar no mueve NADA de lo vendido, ni de Costos
declare a jsonb := pg_temp.ct('CO', pg_temp.a() + 4, pg_temp.b()); c jsonb := pg_temp.cp('cocina', 'CO', null, pg_temp.a() + 4, pg_temp.b()); k jsonb := pg_temp.c('OW', format('public.inv_receta_costos(%L, %L::date)', 'p322a', pg_temp.h())); fi text; begin
  foreach fi in array array['BOR', 'INC', 'SINP', 'T3'] loop perform pg_temp.liga(fi, pg_temp.a() - 20);
  if (a = pg_temp.ct('CO', pg_temp.a() + 4, pg_temp.b()) and c = pg_temp.cp('cocina', 'CO', null, pg_temp.a() + 4, pg_temp.b()) and pg_temp.igual('p322a', pg_temp.h()) like '% fichas, 0 distintas'
     and (select sum(coalesce((x->>'vendidos')::numeric, 0)) from jsonb_array_elements(k->'filas') x) is not distinct from (select sum(coalesce((x->>'vendidos')::numeric, 0)) from jsonb_array_elements(pg_temp.c('OW', format('public.inv_receta_costos(%L, %L::date)', 'p322a', pg_temp.h()))->'filas') x)) is not true then return false; end if; end loop; return true; end $f$;
select pg_temp.r('H07 ligar un código de cortesía no cambia el consumo, la venta, la cobertura ni Costos', pg_temp.sin_rastro('pg_temp.h07()'));
create function pg_temp.h08() returns boolean language plpgsql as $f$
declare z jsonb; begin perform pg_temp.liga('AG'); z := pg_temp.co();
  return z->>'sin_detalle' = '0' and z->>'sin_costo' = '1' and pg_temp.re(z, 'cortesia_comida')->>'al_menos' = 'true' and (select x->>'fuente' = 'ligada' and x->>'estado' = 'sin_costo' and x->'crc' = 'null'::jsonb from jsonb_array_elements(z->'filas') x where x->>'dia' = (pg_temp.a() + 2)::text)
     and (select x->>'publicada' = 'false' from jsonb_array_elements(z->'codigos') x where x->>'codigo' = 'CORT'); end $f$;
select pg_temp.r('H08 ligada a una ficha que Cocina todavía no dio: «sin costo todavía», nunca ₡ 0', pg_temp.sin_rastro('pg_temp.h08()'));
create function pg_temp.sc(p_id uuid default gen_random_uuid(), p_ts timestamptz default now(), p_area text default 'cocina') returns jsonb language sql as $f$ select pg_temp.an(p_area, '{"motivo": "sin_comida"}', p_ts, 'TAB', null, p_id) $f$;
create function pg_temp.h09() returns boolean language plpgsql as $f$
declare a uuid := gen_random_uuid(); b jsonb; m uuid := gen_random_uuid(); begin
  if not pg_temp.er(pg_temp.sc(gen_random_uuid(), now(), 'barra'), '22023', 'lo dice Cocina') or not pg_temp.ok(pg_temp.sc(a)) then return false; end if;
  b := pg_temp.sc(a); if b->>'repetida' <> 'true' then return false; end if;
  b := pg_temp.sc(); if b->>'id' <> a::text or b->>'repetida' <> 'true' or pg_temp.je()->>'sin_comida' <> a::text or pg_temp.je()->'anotado' <> '[]'::jsonb or pg_temp.je()->'ultima' <> 'null'::jsonb then return false; end if;      -- desde otra tablet: la misma
  if not pg_temp.ok(pg_temp.anular('cocina', a)) or pg_temp.je()->'sin_comida' <> 'null'::jsonb or not pg_temp.ok(pg_temp.sc()) then return false; end if;
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 14), now(), 'TAB', null, m);      -- al final sí hubo: la marca se anula sola
  return pg_temp.je()->'sin_comida' = 'null'::jsonb and pg_temp.er(pg_temp.sc(), 'P0001', 'ya hay comida') and (select count(*) = 1 and max(motivo) = 'personal' from public.inv_consumo_fuera_venta where anulada_en is null); end $f$;
select pg_temp.r('H09 «Hoy no hubo comida»: un toque de Cocina, una sola marca por día aunque la manden dos tablets, se anula, y anotar una comida la reemplaza', pg_temp.sin_rastro('pg_temp.h09()'));
create function pg_temp.h10() returns boolean language plpgsql as $f$      -- A+2 comida · A+3 no hubo · A+4 solo un trago de Barra · A+5, por gerencia · A+6 nada
declare z jsonb; p jsonb; begin
  perform pg_temp.an('cocina', pg_temp.fi('personal', 'CD', 5), pg_temp.dd()); perform pg_temp.sc(gen_random_uuid(), pg_temp.ts(pg_temp.a() + 3, '13:00')); perform pg_temp.an('barra', pg_temp.fi('personal', 'TA', 1), pg_temp.ts(pg_temp.a() + 4, '13:00'));
  if not pg_temp.ok(pg_temp.ge('MA', 'cocina', jsonb_build_object('motivo', 'sin_comida', 'dia', pg_temp.a() + 5))) then return false; end if;
  z := pg_temp.co(); p := pg_temp.cp('cocina')->'teorico'->'anotado'->'por_saber';
  return z->>'dias_con_venta' = '7' and z->>'dias_anotados' = '3' and z->>'dias_antes' = '2' and z->'dias_sin_personal' = jsonb_build_array(pg_temp.a() + 4, pg_temp.a() + 6) and jsonb_array_length(z->'dias_sin_comida') = 2 and p->>'dias' = '4' and p->>'personal' = '0'
     and pg_temp.re(z, 'personal')->>'anotaciones' = '2' and not exists (select 1 from jsonb_array_elements(z->'filas') x where x->>'fuente' = 'sin_comida') and z->'anuladas' = '[]'::jsonb; end $f$;
select pg_temp.r('H10 «3 de 7 días»: vale la comida de Cocina o su «no hubo»; un trago de Barra no; y cuántos días son de antes de empezar', pg_temp.sin_rastro('pg_temp.h10()'));
create function pg_temp.h11() returns boolean language plpgsql as $f$      -- se anotó más de lo que se gastó
declare c jsonb; begin perform pg_temp.todos(); perform pg_temp.fue(pg_temp.cort_f(), 'T3'); perform pg_temp.an('cocina', pg_temp.fi('personal', 'T3', 400), pg_temp.dd()); c := pg_temp.cp('cocina')->'teorico'->'costo_area';
  return pg_temp.n(c->'aparte', 'crc') > pg_temp.n(c->'gasto', 'crc') and c->'crc' = 'null'::jsonb and c->>'firme' = 'false' and c->>'pasado' = 'true'; end $f$;
select pg_temp.r('H11 si lo anotado pasa lo gastado, el costo del área no sale negativo ni firme: dice por qué', pg_temp.sin_rastro('pg_temp.h11()'));
create function pg_temp.h12() returns boolean language plpgsql as $f$      -- «de más» con un día sin decir
declare a text; b text; begin perform pg_temp.todos(); perform pg_temp.fue(pg_temp.cort_f(), 'T3'); a := pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'parcial';
  perform pg_temp.anular('cocina', (select id from public.inv_consumo_fuera_venta where dia = pg_temp.a() + 4 and motivo = 'personal'), 'MA'); b := pg_temp.g(pg_temp.cp('cocina'), 'P3')->>'parcial'; return a = 'false' and b = 'true' and pg_temp.cp('barra')->'teorico'->'costo_area'->>'techo' = 'true'; end $f$;
select pg_temp.r('H12 con un solo día sin decir, ningún producto sale con «de más» firme; con todo dicho, sí', pg_temp.sin_rastro('pg_temp.h12()'));

create function pg_temp.h13() returns boolean language plpgsql as $f$      -- W solo lo lleva la ficha AG: se liga desde el día en que termina el período
declare a jsonb; b jsonb; c jsonb; f text; begin
  perform pg_temp.solo_w(); a := pg_temp.cp('barra'); b := pg_temp.ct();
  if pg_temp.g(a, 'W') is not null then return false; end if;
  foreach f in array array['b', 'hoy'] loop
    perform pg_temp.liga('AG', case f when 'b' then pg_temp.b() else pg_temp.h() end); c := pg_temp.cp('barra');
    if c <> a or pg_temp.ct() <> b then return false; end if; end loop;
  return true; end $f$;
create function pg_temp.solo_w() returns void language plpgsql as $f$ begin      -- «AG», publicada, lleva W: un producto que ninguna otra ficha lleva
  insert into public.inv_receta_insumos (id, nombre, unidad_base) values ('00000000-0000-4000-8326-0000000000b1', 'Ingrediente Ficticio W 326', 'ml'); insert into _k322 values ('IW6', '00000000-0000-4000-8326-0000000000b1');
  perform pg_temp.li(jsonb_build_array(pg_temp.ip('IW6', 'W'))); perform pg_temp.pub('AG', 'IW6 50 ml'); end $f$;
select pg_temp.r('H13 ligar un código desde el final del período (o desde hoy) no cambia nada de ese período: tampoco un producto que solo lleva esa ficha', pg_temp.sin_rastro('pg_temp.h13()'));
create function pg_temp.h14() returns boolean language plpgsql as $f$      -- lo que falta en Cocina no tapa un «de más» de Barra, salvo en lo que llevan las dos; y al revés
declare b jsonb; c jsonb; begin
  perform pg_temp.todos(), pg_temp.fue(pg_temp.cort_f(), 'T3'); perform pg_temp.an('cocina', pg_temp.fi('personal', 'AG', 1), pg_temp.dd());
  b := pg_temp.cp('barra'); c := pg_temp.cp('cocina');
  if b->'teorico'->'anotado'->'por_area' <> '{"barra": {"personal": 0, "cortesia": 0, "genericas": 0, "dias": 0}, "cocina": {"personal": 1, "cortesia": 0, "genericas": 0, "dias": 0}}'::jsonb or pg_temp.g(c, 'P3')->>'parcial' <> 'true' then return false; end if;
  update public.pos_ndf_ticket_lines set monto = 0 where codigo_producto = 'SD' and ticket_id in (select id from public.pos_ndf_tickets where local = 'p322a'); perform pg_temp.pos('SD', null);      -- la bebida, toda decidida
  b := pg_temp.cp('barra'); if pg_temp.g(b, 'V')->>'parcial' <> 'false' or pg_temp.g(b, 'X')->>'parcial' <> 'false' or b->'teorico'->'comparados'->'personal'->>'al_menos' <> 'false' or b->'teorico'->'costo_area'->>'techo' <> 'true' then return false; end if;
  perform pg_temp.pub('TPRE', '@PRE 45 g, IX 1 ml'); b := pg_temp.cp('barra');      -- ahora un plato de Cocina también lleva X
  return pg_temp.g(b, 'V')->>'parcial' = 'false' and pg_temp.g(b, 'X')->>'parcial' = 'true' and b->'teorico'->'comparados'->'personal'->>'al_menos' = 'true'; end $f$;
select pg_temp.r('H14 lo que falta saber en Cocina no saca de «Para mirar» un producto de Barra, salvo que lo lleven las dos', pg_temp.sin_rastro('pg_temp.h14()'));
-- @@GUARDA-R@@
create function pg_temp.frena() returns text language plpgsql as $f$ begin execute pg_temp.guarda_r(); return null; exception when raise_exception then return sqlerrm; end $f$;
create function pg_temp.h15() returns boolean language plpgsql as $f$
declare v_lote uuid; begin
  if pg_temp.frena() is not null then return false; end if;
  perform pg_temp.liga('T3', pg_temp.a() + 3); if pg_temp.frena() not like '%hay códigos de cortesía ligados: p322a CORT (lote %' then return false; end if;
  select lote_id into v_lote from public.inv_receta_pos where pos_codigo = 'CORT' and vigente; perform pg_temp.c('CO', format('public.inv_receta_lote_deshacer(%L::uuid)', v_lote)); if pg_temp.frena() is not null then return false; end if;      -- deshecho: sigue
  perform pg_temp.liga('T3', pg_temp.a() + 3); perform pg_temp.c('CO', format('public.inv_receta_pos_lote(%L::uuid, ''p322a'', %L::jsonb)', gen_random_uuid(), jsonb_build_array(jsonb_build_object('codigo', 'CORT', 'destino', 'no_gasta', 'desde', pg_temp.a() + 3))));
  return pg_temp.frena() is null; end $f$;      -- pasado a «no gasta»: sigue
select pg_temp.r('H15 la vuelta atrás se para si hay códigos de cortesía ligados, y sigue con el lote deshecho o el código en «no gasta»', pg_temp.sin_rastro('pg_temp.h15()'));

-- ── M. Mutaciones ──
create temp table _x326 (mut text, fn text, de text, a text, chequeo text) on commit drop;
insert into _x326 values
 ('n01 lo del personal queda en la diferencia', 'C', 're.gasto - te.v - te.k - te.s as dif', 're.gasto - te.v - te.k as dif', 'pg_temp.c02()'),
 ('n02 una cortesía queda en la diferencia', 'C', 're.gasto - te.v - te.k - te.s as dif', 're.gasto - te.v - te.s as dif', 'pg_temp.c02()'),
 ('n03 el costo del área sin restarlas', 'C', 'else round(w.g - w.a, 2) end', 'else round(w.g, 2) end', 'pg_temp.c03()'),
 ('n04 no resta lo que ninguna ficha lleva', 'C', 'z.a + z.b as a', 'z.a as a', 'pg_temp.c03()'),
 ('n05 cuenta una anulada', 'F', 'f.anulada_en is null and f.pos_factura is null', 'f.pos_factura is null', 'pg_temp.c01()'),
 ('n06 un detalle anulado sigue contando', 'F', 'and d.anulada_en is null', '', 'pg_temp.d05()'),
 ('n07 se detalla dos veces la misma línea', 'A', 'if v_linea.fuente = ''detalle'' then', 'if false then', 'pg_temp.sin_indice(''pg_temp.d02()'')'),
 ('n08 una «sin detalle» entra a un renglón', 'F', 'case when r.id is not null then case when r.area', 'case when true then case when r.area', 'pg_temp.d01()'),
 ('n09 un trago del personal va a cortesías', 'F', 'when f.motivo in (''personal'', ''sin_comida'') then ''personal''', 'when false then ''personal''', 'pg_temp.d08()'),
 ('n10 un colón al aparato', 'J', '''unidad'', x.unidad) order by lower(x.nombre)', '''unidad'', x.unidad, ''costo'', 1) order by lower(x.nombre)', 'pg_temp.p04()'),
 ('n11 quién anotó, al aparato', 'J', '''del_pos'', an.pos_factura is not null', '''quien'', an.empleado_id, ''del_pos'', an.pos_factura is not null', 'pg_temp.p04()'),
 ('n12 anota cualquiera desde la tablet', 'Q', 'where j.id = p_empleado) then', 'where true) then', 'pg_temp.p01()'),
 ('n13 con sesión entra cualquiera', 'Q', 'if public._inv_conteo_gerencia(p_local) is not true then', 'if false then', 'pg_temp.p02a()'),
 ('n14 el costo lo ve cualquiera', 'K', '#candados', '', 'pg_temp.p02()'),
 ('n15 el jefe anula sin plazo', 'U', '> 1 then', '> 1000 then', 'pg_temp.p09()'),
 ('n16 la medianoche corta el día', 'public._inv_fuera_venta_dia(timestamptz)', 'interval ''5 hours''', 'interval ''0''', 'pg_temp.t06()'),
 ('n17 se queda con las unidades de cuando se detalló', 'F', 'r.id, null, l.uds * case', 'r.id, null, coalesce(d.cantidad, l.uds) * case', 'pg_temp.d04()'),
 ('n18 convierte sola una unidad que cambió', 'F', 'p.id is null or p.unidad = f.unidad', 'true', 'pg_temp.d12()'),
 ('n19 el costo de hoy, no el de ese día', 'H', 'public._inv_costos_a_fecha(p_local, d.dia, d.ps)', 'public._inv_costos_a_fecha(p_local, current_date, d.ps)', 'pg_temp.d13()'),
 ('n20 el de un producto suelto, también', 'K', 'public._inv_costos_a_fecha(p_local, d.dia, d.ps)', 'public._inv_costos_a_fecha(p_local, current_date, d.ps)', 'pg_temp.d13()'),
 ('n21 la ficha de hoy, no la de ese día', 'H', 'from q cross join lateral (select public._recetario_vigente(q.r, p_local, q.d) as ver) v', 'from q cross join lateral (select public._recetario_vigente(q.r, p_local, current_date) as ver) v', 'pg_temp.d14()'),
 ('n22 una incompleta pasa por completa', 'K', 'when c.completo or pc.referencia', 'when c.costo > 0 or pc.referencia', 'pg_temp.d09()'),
 ('n23 no avisa el repetido', 'K', 'and (g.fuente = ''app'') <> (f.fuente = ''app'')', 'and false', 'pg_temp.d07()'),
 ('n24 una cortesía tapa un día sin comida', 'K', 'and f.renglon = ''personal''', '', 'pg_temp.d11()'),
 ('n25 las porciones como tandas', 'N', 'coalesce(sum(fv.cantidad / f.porciones) filter (where fv.personal), 0)', 'coalesce(sum(fv.cantidad) filter (where fv.personal), 0)', 'pg_temp.c02()'),
 ('n26 lo que el PoS ya cuenta entra otra vez', 'N', 'f.fuente in (''app'', ''detalle'', ''ligada'')', 'f.fuente in (''app'', ''detalle'', ''ligada'', ''pos'')', 'pg_temp.c02()'),
 ('n27 un producto anotado no llega a su grupo', 'N', 'from fvp z group by', 'from fvp z where false group by', 'pg_temp.c02()'),
 ('n28 el día de la tablet lo elige quien manda', 'A', 'if j.perfil_id is null or n.dia is null then n.dia := public._inv_fuera_venta_dia(n.momento); end if;      -- la', 'if n.dia is null then n.dia := public._inv_fuera_venta_dia(n.momento); end if;      -- la', 'pg_temp.p21()'),
 ('n29 vale la hora en que llegó', 'A', 'else now() - greatest(v_reloj - n.anotada_en, interval ''0'') end', 'else now() end', 'pg_temp.t05()'),
 ('n30 se ofrece decir qué fue sin límite', 'A', 'public._inv_fuera_venta_dia(n.momento) - 14', 'public._inv_fuera_venta_dia(n.momento) - 60', 'pg_temp.d06()'),
 ('n31 lo que no gasta producto sale como cortesía', 'F', 'and k.destino is distinct from ''no_gasta''', '', 'pg_temp.d15b()'),
 ('n32 con dos jefes entrega las fichas', 'J', 'if v_jefe is null and jsonb_array_length(v_jefes) = 1 then', 'if v_jefe is null then', 'pg_temp.p05()'),
 ('n33 el margen no cuenta lo del personal', 'C', 'greatest(re.lectura, 0.03 * (te.v + te.k + te.s)) as margen', 'greatest(re.lectura, 0.03 * (te.v + te.k)) as margen', 'pg_temp.m33()'),
 ('n34 acepta un producto que el área no cuenta', 'A', 'where x.id = n.producto_id and x.unidad = n.unidad', 'where true', 'pg_temp.m34()'),
 ('n35 acepta una ficha de la otra área', 'A', 'and r.activa and public._recetario_area_jefe(r.area) = p_area', '', 'pg_temp.m35()'),
 ('n36 la unidad vieja al precio de la nueva', 'K', 'pc.dia = f.dia and f.vale', 'pc.dia = f.dia', 'pg_temp.f01()'),
 ('n37 lo que no se sabe es ₡ 0', 'public._inv_monto(numeric,boolean)', 'not (coalesce(p_falta, true) and round(coalesce(p_suma, 0), 2) = 0)', 'true', 'pg_temp.f03t()'),
 ('n38 el monto de una fila sin costo', 'K', 'case when x.estado in (''completo'', ''al_menos'') then x.bruto end, x.estado <> ''completo''', 'x.bruto, false', 'pg_temp.f03t()'),
 ('n39 una sin detalle no afloja los renglones', 'K', 'exists (select 1 from x where x.estado = ''sin_detalle'')', 'false', 'pg_temp.f03(''todo + genérica'')'),
 ('n40 un día sin anotar no afloja el renglón', 'K', 'then exists (select 1 from sin)', 'then false', 'pg_temp.f03(''nada'')'),
 ('n41 el costo del área firme con fichas sin terminar', 'C', 'z.falta or v_fp or v_fc as fa', 'z.falta as fa', 'pg_temp.f03t()'),
 ('n42 … o con cortesías sin detalle', 'C', 'v_fc := (n->''anotado''->''por_saber''->>''cortesia'')::int + (n->''anotado''->''por_saber''->>''genericas'')::int > 0', 'v_fc := (n->''anotado''->''por_saber''->>''cortesia'')::int > 0', 'pg_temp.f03(''todo + genérica'')'),
 ('n43 … o con días sin anotar', 'C', '''personal'')::int + (n->''anotado''->''por_saber''->>''dias'')::int > 0', '''personal'')::int > 0', 'pg_temp.h12()'),
 ('n44 … o con productos sin contar', 'C', 'fr.se_gasto is null or fr.se_gasto < 0 or (fr.se_gasto > 0 and fr.colones is null)', 'false', 'pg_temp.f03t()'),
 ('n45 la ficha incompleta del PoS no cuenta como falta', 'N', 'mal.raiz is not null))) as falta', 'false))) as falta', 'pg_temp.f03(''todo + PoS incompleto'')'),
 ('n46 una sin publicar no cuenta como falta', 'N', 'f.receta_id is not null and (vig.ver is null or', 'f.receta_id is not null and (false or', 'pg_temp.f03(''todo + sin publicar'')'),
 ('n47 dos tablets, sin aviso', 'public._inv_fuera_venta_repetida(public.inv_consumo_fuera_venta,public.inv_consumo_fuera_venta)', 'a.id <> b.id', 'false', 'pg_temp.g01()'),
 ('n48 avisa también con otro turno', 'public._inv_fuera_venta_repetida(public.inv_consumo_fuera_venta,public.inv_consumo_fuera_venta)', 'coalesce(a.turno = b.turno, true)', 'true', 'pg_temp.g01()'),
 ('n49 «anoche» no corre el día', 'A', 'n.dia := public._inv_fuera_venta_dia(n.momento) - 1; n.turno', 'n.turno', 'pg_temp.g03()'),
 ('n50 corregir deja las dos', 'A', 'if v_corrige is not null then', 'if false then', 'pg_temp.g04()'),
 ('n51 una factura sin cobrar sigue como venta', 'N', 't.sin_cobro or floor', 'floor', 'pg_temp.h01()'),
 ('n52 … y no llega a cortesías', 'F', ' or public._pos_sin_cobrar(tk))', ')', 'pg_temp.h01()'),
 ('n53 a cuenta pasa por cortesía', 'public._pos_sin_cobrar(public.pos_ndf_tickets)', 'and coalesce(t.cxc_crc, 0) = 0', '', 'pg_temp.h01()'),
 ('n54 sin total pasa por cortesía', 'public._pos_sin_cobrar(public.pos_ndf_tickets)', 't.total_crc = 0', 'coalesce(t.total_crc, 0) = 0', 'pg_temp.h01()'),
 ('n55 pagada a medias pasa por cortesía', 'public._pos_sin_cobrar(public.pos_ndf_tickets)', 't.total_crc = 0', 't.total_crc < 100', 'pg_temp.h01()'),
 ('n56 entran las personas', 'F', 'and not coalesce(ln.es_pax, false)', '', 'pg_temp.h03()'),
 ('n57 el código ligado toma costo para atrás', 'F', '<= q.dia as desde_ya', 'is not null as desde_ya', 'pg_temp.h04()'),
 ('n58 el código ligado no llega al consumo', 'N', 'f.fuente in (''app'', ''detalle'', ''ligada'')', 'f.fuente in (''app'', ''detalle'')', 'pg_temp.h04()'),
 ('n60 una línea ligada se detalla a mano', 'A', 'if v_linea.fuente = ''ligada'' then', 'if false then', 'pg_temp.h06()'),
 ('n61 el vínculo le gana a lo que alguien dijo', 'F', 'when d.id is not null then ''detalle'' when k.desde_ya and k.destino = ''receta'' then ''ligada''', 'when k.desde_ya and k.destino = ''receta'' then ''ligada'' when d.id is not null then ''detalle''', 'pg_temp.h06()'),
 ('n62 un trago de Barra tapa el día', 'K', 'and f.renglon = ''personal'' and f.area = ''cocina''', 'and f.renglon = ''personal''', 'pg_temp.h10()'),
 ('n63 … también en el consumo', 'N', 'and fv0.area = ''cocina''', '', 'pg_temp.h10()'),
 ('n64 «no hubo» lo dice Barra', 'A', 'if p_area <> ''cocina'' then', 'if false then', 'pg_temp.h09()'),
 ('n65 «no hubo» y comida a la vez', 'A', 'if n.motivo = ''personal'' and p_area = ''cocina'' then', 'if false then', 'pg_temp.h09()'),
 ('n66 el costo del área, negativo', 'C', 'round(w.g - w.a, 2) < 0 or (', 'false or (', 'pg_temp.h11()'),
 ('n67 … y firme', 'C', 'and round(w.g - w.a, 2) >= 0', '', 'pg_temp.h11()'),
 ('n68 «de más» firme con días sin decir', 'C', 'v_p or v_c or ((re.compartido', '((re.compartido', 'pg_temp.h12()'),
 ('n70 ligar mete la ficha en períodos de antes', 'N', 'p.pos_codigo not in (select vl.codigo', 'true or p.pos_codigo not in (select vl.codigo', 'pg_temp.h13()'),
 ('n71 lo de Cocina tapa a Barra', 'C', 'and (v_po or v_co)) or v_sin_dias', 'or (v_po or v_co)) or v_sin_dias', 'pg_temp.h14()'),
 ('n72 lo que llevan las dos, sin mirar la otra', 'C', 'and (v_po or v_co)) or v_sin_dias', 'and false) or v_sin_dias', 'pg_temp.h14()'),
 ('n69 la marca cuenta como algo sin costo', 'N', 'f.fuente not in (''sin_comida'', ''generica'')', 'f.fuente <> ''generica''', 'pg_temp.h10()');
create function pg_temp.p02a() returns boolean language sql as $f$ select pg_temp.er(pg_temp.ge('CK', 'cocina', pg_temp.fi('personal', 'CD', 1)), '42501', 'Solo el jefe') $f$;
create function pg_temp.d15b() returns boolean language plpgsql as $f$ begin perform pg_temp.vender(pg_temp.dd()::date, 'PER', 9, 0); return pg_temp.re(pg_temp.co(), 'cortesia_bebida')->>'anotaciones' = '1'; end $f$;
create function pg_temp.m33() returns boolean language plpgsql as $f$ begin perform pg_temp.an('barra', pg_temp.pr('personal', 'V', 20, 'ud'), pg_temp.dd()); return pg_temp.n(pg_temp.g(pg_temp.cp(), 'V'), 'margen') = 0.03 * 65; end $f$;
create function pg_temp.m34() returns boolean language sql as $f$ select pg_temp.er(pg_temp.an('cocina', pg_temp.pr('personal', 'X', 1, 'botella')), '22023') $f$;
create function pg_temp.m35() returns boolean language sql as $f$ select pg_temp.er(pg_temp.an('cocina', pg_temp.fi('personal', 'TA', 1)), '22023') $f$;
create function pg_temp.sin_indice(p text) returns boolean language plpgsql as $f$ declare v boolean; begin drop index public.inv_consumo_fuera_venta_pos_uq; execute 'select ' || p into v; return v; end $f$;
delete from _m322;
-- @@ARNES-322@@
create function pg_temp.fn6(p text) returns text language sql as $f$ select case p when 'F' then 'public._inv_fuera_venta(text,date,date)' when 'H' then 'public._inv_fichas_costo(text,uuid[],date[])' when 'K' then 'public.inv_fuera_venta_costo(text,date,date)' when 'J' then 'public.inv_fuera_venta_jefe(text,text,uuid,text)'
  when 'A' then 'public.inv_fuera_venta_anotar(text,text,uuid,jsonb,text)' when 'U' then 'public.inv_fuera_venta_anular(text,text,uuid,uuid,text)' when 'Q' then 'public._inv_fuera_venta_quien(text,text,uuid,text)' else p end $f$;
select pg_temp.mutar(null, null, null, null, c) from (select distinct chequeo as c from _x326) z;
select pg_temp.mutar(mut, pg_temp.fn6(fn), de, a, chequeo) from _x326;

-- ── P2: con la siembra de la 322 (9 000 facturas, 54 000 líneas) y un año de anotaciones: 4 por día, y 300 genéricas ──
-- @@P2-322@@
insert into public.inv_consumo_fuera_venta (id, location_id, area, dia, motivo, receta_id, cantidad, unidad, por_que, anotada_en, momento, perfil_id)
select gen_random_uuid(), 'p322p', case when q.n % 5 < 2 then 'barra' else 'cocina' end, pg_temp.h() - d, case when i <= 2 then 'personal' else 'cortesia' end, q.id, i, 'porcion', case when i > 2 then 'invitacion' end, now(), pg_temp.ts(pg_temp.h() - d, '13:00'), pg_temp.k('OW')
  from generate_series(1, 365) d, generate_series(1, 4) i join lateral (select * from _q322 where t = 'r') q on true where q.n = 1 + (d * 7 + i * 31) % 300;
update public.pos_ndf_ticket_lines l set familia = 17, codigo_producto = 'CORT', monto = 0 where l.id in (select l2.id from public.pos_ndf_ticket_lines l2 join public.pos_ndf_tickets t on t.id = l2.ticket_id where t.local = 'p322p' order by l2.id limit 300);
analyze public.inv_consumo_fuera_venta; analyze public.pos_ndf_ticket_lines;
do $p2$
declare t0 timestamptz; v jsonb; m numeric[] := '{}'; x record; begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  for x in select * from (values (1, 30), (2, 91)) q(o, d) order by o loop
    t0 := clock_timestamp(); v := public.inv_fuera_venta_costo('p322p', pg_temp.h() - x.d, pg_temp.h() + 1); m := m || round(extract(epoch from clock_timestamp() - t0) * 1000);
  end loop;
  t0 := clock_timestamp(); v := public.inv_fuera_venta_jefe(null, 'cocina', null, 'p322p'); m := m || round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); v := public.inv_consumo_producto('p322p', 'cocina', pg_temp.h() - 7, pg_temp.h()); m := m || round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); v := public.inv_consumo_producto('p322p', 'cocina', pg_temp.h() - 91, pg_temp.h()); m := m || round(extract(epoch from clock_timestamp() - t0) * 1000);
  perform pg_temp.r('P2 el triple de prod: el costo de un mes, la pantalla de la tablet y el consumo de una semana, menos de 3 000 ms cada uno', m[1] < 3000 and m[3] < 3000 and m[4] < 3000, m::text);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('t322.p2', format('costo 1 mes %s ms · 3 meses %s · tablet %s · consumo de Cocina 1 semana %s · 3 meses %s', m[1], m[2], m[3], m[4], m[5]), true);
end $p2$;
select pg_temp.r('P2b también con volumen, el costo por ficha es el de la 309', pg_temp.igual('p322p', pg_temp.h() - 20) like '% fichas, 0 distintas', pg_temp.igual('p322p', pg_temp.h() - 20));

-- ── vuelta atrás ──
-- @@326R@@
select pg_temp.r('R1 vuelta atrás con anotaciones: las tres de la 322 vuelven a su cuerpo (md5); la tabla, con su candado y sin acceso, se queda', to_regclass('public.inv_consumo_fuera_venta') is not null and to_regprocedure('public.inv_fuera_venta_costo(text,date,date)') is null
  and not exists (select 1 from pg_proc where proname like '%fuera_venta%' and proname <> '_inv_fuera_venta_candado') and pg_temp.cp('barra')->'teorico' ? 'personal_anotado' and pg_temp.g(pg_temp.cp('cocina'), 'P3') - 'personal' - 'parcial' = pg_temp.g((select co from _antes), 'P3') - 'personal' - 'parcial');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_n int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), ' | ') filter (where not ok) into v_ok, v_esp, v_mal from _r322;
  select string_agg(mut || case when cae is null then ' ERROR' else ' NO muerde' end, ', ') filter (where cae is not true), count(*) filter (where cae is not true), count(*) into v_mut, v_mut_mal, v_n from _m322;
  if v_ok < v_esp or v_mut_mal > 0 or v_n <> 71 or v_esp < 194 then
    raise exception '326-FALLAN: pasaron % de % · fallan: % · mutaciones (%): % · P2: %', v_ok, v_esp, v_mal, v_n, v_mut, current_setting('t322.p2', true);
  end if;
  raise exception '326-OK: pasaron % de % (con los de la 322) · % mutaciones, todas muerden · P2: % · rollback ok', v_ok, v_esp, v_n, current_setting('t322.p2', true);
end
$fin$;
