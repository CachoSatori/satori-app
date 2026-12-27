-- 326_pruebas · Recetario PR 12: cortesías y comida del personal. En UNA transacción descartada (base local, o staging con el conector). Nunca prod.
-- Se arma con scripts/sql/326_pruebas.py. Resultado: «326-OK …» o «326-FALLAN …». Todo ficticio. La cuenta a mano de las 10 anotaciones está en
-- docs/pases/PASE-326-cortesias-y-personal.md: los números de acá salen de ESA cuenta, no de la función.
-- @@CASOS-322@@   (siembra y casos de la 322, con la 326 puesta)

-- ── siembra propia ──
insert into _k322 (k, id) select x, ('00000000-0000-4000-8326-' || lpad(n::text, 12, '0'))::uuid from unnest(array['JC', 'JB', 'NO', 'JO', 'TAB', 'TOT', 'CD', 'TTA']) with ordinality u(x, n);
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
  select (x->>'cortesias_sin_detalle')::int = 4 and x->'anotado' = '{"personal": 0, "cortesias": 0, "a_medias": 0, "sueltos": []}'::jsonb and (x->'costo_area'->>'aparte_crc')::numeric = 2160 and (x->'costo_area'->>'crc')::numeric = 215500 - 2160 from (select pg_temp.cp()->'teorico' as x) z $f$;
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
  return pg_temp.re(z, 'personal')->>'crc' is null and (pg_temp.re(z, 'personal')->>'al_menos')::boolean and z->>'sin_costo' = '1' and pg_temp.cp('cocina')->'teorico'->'anotado'->>'a_medias' = '1' and pg_temp.g(pg_temp.cp('cocina'), 'P3') = pg_temp.g((select co from _antes), 'P3');
end $f$;
select pg_temp.r('T03 anotada antes de escribir la ficha: cuenta como «sin costo todavía», nunca ₡ 0, y no mueve la diferencia', pg_temp.sin_rastro('pg_temp.t03()'));
-- «Comida del día A»: rinde 10 porciones con 1 000 g de I3 y 500 ml de IJ
select pg_temp.pub('CD', 'I3 1000 g, IJ 500 ml', 10);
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
  return v <@ array['ahora', 'antes', 'anotado', 'anulada', 'area', 'cantidad', 'codigo', 'comidas', 'del_pos', 'dia', 'factura', 'hoy', 'id', 'jefe', 'jefes', 'momento', 'motivo', 'nombre', 'nota', 'platos', 'por_que', 'pos', 'producto_id', 'productos', 'receta_id', 'sin_detalle', 'turno', 'ultima', 'unidad']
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
create function pg_temp.diez() returns void language plpgsql as $f$ begin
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
  perform pg_temp.an('cocina', jsonb_build_object('motivo', 'cortesia', 'receta_id', pg_temp.k('T3'), 'cantidad', 1, 'factura', (select t.numero_factura from public.pos_ndf_tickets t join public.pos_ndf_ticket_lines l on l.ticket_id = t.id where l.codigo_producto = 'CORT' and t.local = 'p322a'), 'codigo', 'CORT'));      -- 10 · la genérica × 4 fue T3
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
     and pg_temp.n(b->'teorico'->'comparados', 'personal_crc') = 7200 + 2400 and pg_temp.n(b->'teorico'->'anotado', 'a_medias') = 2 and b->'teorico'->>'cortesias_sin_detalle' = '0' and pg_temp.g(b, 'W') is null;
end $f$;
select pg_temp.r('C02 RC-14: lo anotado sale de la diferencia, en la unidad de cada producto, y se ve en su columna', pg_temp.sin_rastro('pg_temp.c02()'));
create function pg_temp.c03() returns boolean language plpgsql as $f$
declare b jsonb; begin perform pg_temp.diez(); b := pg_temp.cp('barra')->'teorico'->'costo_area';
  return pg_temp.n(b, 'gasto_crc') = 215500 and pg_temp.cerca(pg_temp.n(b, 'aparte_crc'), 480 * 24 + 3 * 800 + 1000) and pg_temp.cerca(pg_temp.n(b, 'crc'), 215500 - 480 * 24 - 2400 - 1000) and b->>'falta' = 'false'
     and pg_temp.cerca(pg_temp.n(pg_temp.cp('cocina')->'teorico'->'costo_area', 'aparte_crc'), 2700 * pg_temp.i3() + 700 / 450.0 * 3000, 0.5); end $f$;
select pg_temp.r('C03 el costo de cada área, sin lo que se fue aparte: también la botella que ninguna ficha lleva', pg_temp.sin_rastro('pg_temp.c03()'));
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
  return pg_temp.re(z, 'personal')->>'crc' is null and z->>'sin_costo' = '1' and pg_temp.n(pg_temp.g(pg_temp.cp(), 'V'), 'personal') = 0 and pg_temp.cp()->'teorico'->'anotado'->>'a_medias' = '1'; end $f$;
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

-- ── M. Mutaciones ──
create temp table _x326 (mut text, fn text, de text, a text, chequeo text) on commit drop;
insert into _x326 values
 ('n01 lo del personal queda en la diferencia', 'C', 're.gasto - te.v - te.k - te.s as dif', 're.gasto - te.v - te.k as dif', 'pg_temp.c02()'),
 ('n02 una cortesía queda en la diferencia', 'C', 're.gasto - te.v - te.k - te.s as dif', 're.gasto - te.v - te.s as dif', 'pg_temp.c02()'),
 ('n03 el costo del área sin restarlas', 'C', '(r->>''se_gasto_crc'')::numeric - z.a - z.b, 2)', '(r->>''se_gasto_crc'')::numeric, 2)', 'pg_temp.c03()'),
 ('n04 no resta lo que ninguna ficha lleva', 'C', '- z.a - z.b, 2)', '- z.a, 2)', 'pg_temp.c03()'),
 ('n05 cuenta una anulada', 'F', 'f.anulada_en is null and f.pos_factura is null', 'f.pos_factura is null', 'pg_temp.c01()'),
 ('n06 un detalle anulado sigue contando', 'F', 'and d.anulada_en is null', '', 'pg_temp.d05()'),
 ('n07 se detalla dos veces la misma línea', 'A', 'if v_linea.fuente = ''detalle'' then', 'if false then', 'pg_temp.sin_indice(''pg_temp.d02()'')'),
 ('n08 una «sin detalle» entra a un renglón', 'F', 'case when d.id is not null then case when r.area', 'case when true then case when r.area', 'pg_temp.d01()'),
 ('n09 un trago del personal va a cortesías', 'F', 'when f.motivo = ''personal'' then ''personal''', 'when false then ''personal''', 'pg_temp.d08()'),
 ('n10 un colón al aparato', 'J', '''unidad'', x.unidad) order by lower(x.nombre)', '''unidad'', x.unidad, ''costo'', 1) order by lower(x.nombre)', 'pg_temp.p04()'),
 ('n11 quién anotó, al aparato', 'J', '''del_pos'', an.pos_factura is not null', '''quien'', an.empleado_id, ''del_pos'', an.pos_factura is not null', 'pg_temp.p04()'),
 ('n12 anota cualquiera desde la tablet', 'Q', 'where j.id = p_empleado) then', 'where true) then', 'pg_temp.p01()'),
 ('n13 con sesión entra cualquiera', 'Q', 'if public._inv_conteo_gerencia(p_local) is not true then', 'if false then', 'pg_temp.p02a()'),
 ('n14 el costo lo ve cualquiera', 'K', '#candados', '', 'pg_temp.p02()'),
 ('n15 el jefe anula sin plazo', 'U', '> 1 then', '> 1000 then', 'pg_temp.p09()'),
 ('n16 la medianoche corta el día', 'public._inv_fuera_venta_dia(timestamptz)', 'interval ''5 hours''', 'interval ''0''', 'pg_temp.t06()'),
 ('n17 se queda con las unidades de cuando se detalló', 'F', 'd.receta_id, null, l.uds,', 'd.receta_id, null, coalesce(d.cantidad, l.uds),', 'pg_temp.d04()'),
 ('n18 convierte sola una unidad que cambió', 'F', 'p.id is null or p.unidad = f.unidad', 'true', 'pg_temp.d12()'),
 ('n19 el costo de hoy, no el de ese día', 'H', 'public._inv_costos_a_fecha(p_local, d.dia, d.ps)', 'public._inv_costos_a_fecha(p_local, current_date, d.ps)', 'pg_temp.d13()'),
 ('n20 el de un producto suelto, también', 'K', 'public._inv_costos_a_fecha(p_local, d.dia, d.ps)', 'public._inv_costos_a_fecha(p_local, current_date, d.ps)', 'pg_temp.d13()'),
 ('n21 la ficha de hoy, no la de ese día', 'H', 'from q cross join lateral (select public._recetario_vigente(q.r, p_local, q.d) as ver) v', 'from q cross join lateral (select public._recetario_vigente(q.r, p_local, current_date) as ver) v', 'pg_temp.d14()'),
 ('n22 una incompleta pasa por completa', 'K', 'when c.completo or pc.referencia', 'when c.costo > 0 or pc.referencia', 'pg_temp.d09()'),
 ('n23 no avisa el repetido', 'K', 'and (g.fuente = ''app'') <> (f.fuente = ''app'')', 'and false', 'pg_temp.d07()'),
 ('n24 una cortesía tapa un día sin comida', 'K', 'and f.renglon = ''personal''', '', 'pg_temp.d11()'),
 ('n25 las porciones como tandas', 'N', 'coalesce(sum(fv.cantidad / f.porciones) filter (where fv.personal), 0)', 'coalesce(sum(fv.cantidad) filter (where fv.personal), 0)', 'pg_temp.c02()'),
 ('n26 lo que el PoS ya cuenta entra otra vez', 'N', 'f.fuente in (''app'', ''detalle'')', 'f.fuente in (''app'', ''detalle'', ''pos'')', 'pg_temp.c02()'),
 ('n27 un producto anotado no llega a su grupo', 'N', 'from fvp z group by', 'from fvp z where false group by', 'pg_temp.c02()'),
 ('n28 el día de la tablet lo elige quien manda', 'A', 'if j.perfil_id is null or n.dia is null then', 'if n.dia is null then', 'pg_temp.p21()'),
 ('n29 vale la hora en que llegó', 'A', 'else now() - greatest(v_reloj - n.anotada_en, interval ''0'') end', 'else now() end', 'pg_temp.t05()'),
 ('n30 se ofrece decir qué fue sin límite', 'A', 'public._inv_fuera_venta_dia(n.momento) - 14', 'public._inv_fuera_venta_dia(n.momento) - 60', 'pg_temp.d06()'),
 ('n31 lo que no gasta producto sale como cortesía', 'F', 'and k.destino is distinct from ''no_gasta''', '', 'pg_temp.d15b()'),
 ('n32 con dos jefes entrega las fichas', 'J', 'if v_jefe is null and jsonb_array_length(v_jefes) = 1 then', 'if v_jefe is null then', 'pg_temp.p05()'),
 ('n33 el margen no cuenta lo del personal', 'C', 'greatest(re.lectura, 0.03 * (te.v + te.k + te.s)) as margen', 'greatest(re.lectura, 0.03 * (te.v + te.k)) as margen', 'pg_temp.m33()'),
 ('n34 acepta un producto que el área no cuenta', 'A', 'where x.id = n.producto_id and x.unidad = n.unidad', 'where true', 'pg_temp.m34()'),
 ('n35 acepta una ficha de la otra área', 'A', 'and r.activa and public._recetario_area_jefe(r.area) = p_area', '', 'pg_temp.m35()');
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
  and not exists (select 1 from pg_proc where proname like '%fuera_venta%' and proname <> '_inv_fuera_venta_candado') and pg_temp.cp('barra')->'teorico' ? 'personal_anotado' and pg_temp.g(pg_temp.cp('cocina'), 'P3') - 'personal' = pg_temp.g((select co from _antes), 'P3') - 'personal');

do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_n int;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), ' | ') filter (where not ok) into v_ok, v_esp, v_mal from _r322;
  select string_agg(mut || case when cae is null then ' ERROR' else ' NO muerde' end, ', ') filter (where cae is not true), count(*) filter (where cae is not true), count(*) into v_mut, v_mut_mal, v_n from _m322;
  if v_ok < v_esp or v_mut_mal > 0 or v_n <> 35 or v_esp < 125 then
    raise exception '326-FALLAN: pasaron % de % · fallan: % · mutaciones (%): % · P2: %', v_ok, v_esp, v_mal, v_n, v_mut, current_setting('t322.p2', true);
  end if;
  raise exception '326-OK: pasaron % de % (con los de la 322) · % mutaciones, todas muerden · P2: % · rollback ok', v_ok, v_esp, v_n, current_setting('t322.p2', true);
end
$fin$;
