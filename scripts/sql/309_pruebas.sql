-- 309_pruebas · Recetario PR 9: costo por plato (inv_receta_costos, _inv_costos_a_fecha) y las dudas que se cierran (_recetario_dudas,
-- inv_receta_duda_cerrar, inv_receta_duda_reabrir).
-- En UNA transacción descartada (staging con el conector, o una base local con la 307): aplica la 309, corre los casos, cada
-- MUTACIÓN (función rota a propósito con pg_get_functiondef + replace, en una subtransacción que se deshace), mide P2, aplica
-- el rollback y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/309_pruebas.py.
-- Resultado: «309-OK …» o «309-FALLAN …». MARCADORES: «-- @@309@@» cuerpo de la 309 · «-- @@309R@@» rollback.
--
-- Todo ficticio, local p309a (y p309b). H = hoy en Costa Rica. Las 10 fichas F01–F10 y su cuenta a mano están en
-- docs/pases/PASE-309-recetario-costo-por-plato.md: los números esperados de acá salen de ESA cuenta, no de la función.
-- Productos (₡ sin IVA por unidad de stock): P1 kilo, 10 a 7 000 (H-60) y 10 a 9 000 (H-10) · P2 botella 750 ml, 4 a 2 625 (H-50)
-- y 4 (H-20) · P3 kilo, 30 a 6 000 (H-40), se aprovecha 76 % · P3B kilo, 10 a 5 000 (H-40), 70 % · P4 kilo, 5 a 32 000 (H-45),
-- 80 % · P5 litro, 6 a 4 120 (H-35), 1 litro pesa 1 030 g · P6 unidad, ₡700 a mano · P7 kilo, 5 a 2 000 (H-120) · P8 kilo sin
-- costo · PL litro, 2 a 1 000 (H-5), sin conversión · PX sin contenido · PI inactivo · PC caja de 10 ud.
begin;
-- @@309@@   (aquí va el cuerpo de la 309 sin begin/commit)
create temp table _r309 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m309 (mut text, cae boolean) on commit drop;
create temp table _k309 (k text primary key, id uuid not null) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r309 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
insert into _k309 (k, id) select x, ('00000000-0000-4000-8309-' || lpad(n::text, 12, '0'))::uuid
  from unnest(array['OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX', 'P1', 'P2', 'P3', 'P3B', 'P4', 'P5', 'P6', 'P7', 'P8', 'PL', 'PX', 'PI', 'PC',
    'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9', 'IA', 'IL', 'IX', 'II', 'IC', 'I38', 'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10',
    'F11', 'F12', 'F13', 'Q', 'P', 'R', 'S', 'T', 'N1', 'N2', 'N3', 'N4', 'M1', 'M2', 'M3', 'M4', 'M5', 'C1', 'C2', 'SR', 'G01', 'G02', 'G03', 'G04', 'G05', 'G06',
    'G07', 'G08', 'G09', 'G10', 'G11', 'G12', 'G13', 'G14', 'G15', 'G16', 'LU',
    'P9', 'IB', 'F14', 'JC', 'H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08', 'H09', 'H10', 'H11', 'H12', 'H13', 'H14', 'HP', 'R6', 'H15', 'H16', 'H17', 'H18', 'H19', 'H20', 'H21', 'H22', 'H23', 'H24', 'HQ']) with ordinality u(x, n);
create function pg_temp.k(p_k text) returns uuid language sql stable as $f$ select id from _k309 where k = p_k $f$;
create function pg_temp.h() returns date language sql stable as $f$ select (now() at time zone 'America/Costa_Rica')::date $f$;
create function pg_temp.ids(p text) returns text language plpgsql stable as $f$
declare x record; s text := p;
begin for x in select k, id from _k309 loop s := replace(s, '{' || x.k || '}', x.id::text); end loop; return s; end $f$;

insert into public.locations (id, name) values ('p309a', 'Local Ficticio A'), ('p309b', 'Local Ficticio B') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _k309 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX');
insert into public.profiles (id, full_name, role, is_active) select id, 'Ficticio ' || k, 'runner'::public.user_role, true from _k309 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX')
on conflict (id) do nothing;
update public.profiles p set role = x.rol::public.user_role, is_active = x.k <> 'XX'
  from (values ('OW', 'owner'), ('CO', 'contador'), ('MA', 'manager'), ('MB', 'manager'), ('CK', 'cocina'), ('SA', 'salonero'), ('CJ', 'cajero'), ('XX', 'manager')) x(k, rol) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k309 where k in ('OW', 'CO', 'MA', 'MB', 'CK', 'SA', 'CJ', 'XX'));
insert into public.profile_locations (profile_id, location_id, principal)
select pg_temp.k(k), case k when 'MB' then 'p309b' else 'p309a' end, true from unnest(array['MA', 'MB', 'CK', 'SA', 'CJ', 'XX']) k;

-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.c(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  if p_k is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_k), 'role', 'authenticated')::text, true); set local role authenticated;
  end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.costos(p_u text default 'CO', p_f date default null, p_r text default null, p_l text default 'p309a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_receta_costos(%L, %L::date, %L::uuid)', p_l, p_f, pg_temp.k(p_r))) $f$;
create function pg_temp.f(p jsonb, p_cod text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'filas') x where x->>'codigo' = p_cod $f$;
create function pg_temp.fi(p jsonb, p_k text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'fichas') x where x->>'id' = pg_temp.k(p_k)::text $f$;
create function pg_temp.falta(p jsonb, p_tipo text, p_k text) returns boolean language sql as $f$
  select p->>'estado' = 'incompleto' and p->>'costo' is null and p->>'pct_costo' is null and p->>'margen' is null and p->>'costo_antes' is null and p->>'subio' = 'false'
     and exists (select 1 from jsonb_array_elements(p->'faltan') x where x->>'tipo' = p_tipo and x->>'id' = pg_temp.k(p_k)::text and x->>'nombre' is not null) $f$;
create function pg_temp.cerca(p numeric, p_esp numeric) returns boolean language sql as $f$ select abs(p - p_esp) <= p_esp * 0.0001 $f$;

-- ── siembra ──
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, costo_manual, costo_manual_en, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
select pg_temp.k(k), 'p309a', 'Producto Ficticio ' || k, 'paquete', 'cocina', 'alimentos', 'alimentos', k <> 'PI', c, case when c is not null then now() - interval '100 days' end, pg_temp.k('OW'), 'owner', b, cb, case when b is not null then 'manual' end
  from (values ('P1', null, 'g', 1000), ('P2', null, 'ml', 750), ('P3', null, 'g', 1000), ('P3B', null, 'g', 1000), ('P4', null, 'g', 1000), ('P5', null, 'ml', 1000), ('P6', 700, 'ud', 1),
               ('P7', null, 'g', 1000), ('P8', null, 'g', 1000), ('PL', null, 'ml', 1000), ('PX', 500, null, null), ('PI', 500, 'g', 1000), ('PC', 900, 'ud', 10), ('P9', null, 'g', 1000)) v(k, c, b, cb);
create function pg_temp.compra(p_k text, p_dias int, p_cant numeric, p_costo numeric, p_estado text default 'vigente') returns void language sql as $f$
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original, estado)
  select 'p309a', 'compra', pg_temp.k(p_k), p_cant, p_costo, 'CRC', 1, pg_temp.h() - p_dias, 'prov-309', 'foto', 'p309-' || x, 'p309-' || x, 1, p_cant, p_estado from (select gen_random_uuid() x) g $f$;
select pg_temp.compra(k, d, q, c, e) from (values ('P1', 60, 10, 7000, 'vigente'), ('P1', 10, 10, 9000, 'vigente'), ('P1', 3, 10, 99000, 'a_confirmar'), ('P2', 50, 4, 2625, 'vigente'), ('P2', 20, 4, 2625, 'vigente'),
  ('P3', 40, 30, 6000, 'vigente'), ('P3B', 40, 10, 5000, 'vigente'), ('P4', 45, 5, 32000, 'vigente'), ('P5', 35, 6, 4120, 'vigente'), ('P7', 120, 5, 2000, 'vigente'), ('PL', 5, 2, 1000, 'vigente'), ('P9', 60, 10, 3000, 'vigente'), ('P9', 10, 10, 1000, 'vigente')) v(k, d, q, c, e);
insert into public.inv_receta_insumos (id, nombre, unidad_base) select pg_temp.k(k), 'Ingrediente Ficticio ' || k || ' 309', b
  from (values ('I1', 'g'), ('I2', 'ml'), ('I3', 'g'), ('I4', 'g'), ('I5', 'g'), ('I6', 'ud'), ('I7', 'g'), ('I8', 'g'), ('I9', 'g'), ('IA', 'ml'), ('IL', 'g'), ('IX', 'g'), ('II', 'g'), ('IC', 'g'), ('I38', 'g'), ('IB', 'g')) v(k, b);
insert into public.inv_recetas (id, nombre, area, tipo)
select pg_temp.k(k), 'Ficha Ficticia ' || k || ' 309', 'cocina', case when k in ('Q', 'P', 'R', 'S', 'T', 'SR', 'HP', 'HQ') or k ~ '^[NMC]\d$' then 'preparacion' when k = 'F05' then 'reventa' else 'plato' end
  from _k309 where k ~ '^[FGH]\d\d$' or k in ('Q', 'P', 'R', 'S', 'T', 'SR', 'HP', 'HQ') or k ~ '^[NMC]\d$';
-- «I1 120 g, @P 40 g» → líneas (con @ es una preparación)
create function pg_temp.lineas(p text) returns jsonb language sql as $f$
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(case when a[1] like '@%' then 'subreceta_id' else 'insumo_id' end, pg_temp.k(ltrim(a[1], '@')),
                   'cantidad', nullif(a[2], '-')::numeric, 'unidad', a[3])) order by n)
    from (select string_to_array(btrim(x), ' ') a, n from unnest(string_to_array(p, ',')) with ordinality u(x, n)) z $f$;
create function pg_temp.pub(p_k text, p_lin text, p_rinde numeric default null, p_un text default null) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  perform public.recetario_version_publicar(public.recetario_version_guardar(pg_temp.k(p_k), null, null,
    jsonb_strip_nulls(jsonb_build_object('rinde_cantidad', p_rinde, 'rinde_unidad', p_un)), pg_temp.lineas(p_lin)), null);
  perform set_config('request.jwt.claims', '', true);
end $f$;
-- lo que la 246 no deja publicar (sin rinde, en círculo, 5 niveles): directo, para probar que la lectura igual lo dice
create function pg_temp.pub_mal(p_k text, p_lin text, p_rinde numeric, p_un text) returns void language plpgsql as $f$
declare v uuid := gen_random_uuid();
begin
  insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad) values (v, pg_temp.k(p_k), pg_temp.k('OW'), p_rinde, p_un);
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad)
  select v, n, (x->>'insumo_id')::uuid, (x->>'subreceta_id')::uuid, (x->>'cantidad')::numeric, x->>'unidad' from jsonb_array_elements(pg_temp.lineas(p_lin)) with ordinality e(x, n);
  update public.inv_receta_versiones set estado = 'publicada', numero = 1, vigente_desde = now(), huella = 'x', publicado_por = pg_temp.k('OW'), publicado_en = now() where id = v;
end $f$;
select pg_temp.pub('Q', 'I5 400 g', 500, 'g');
select pg_temp.pub('P', 'I3 600 g, @Q 30 g', 900, 'g');
select pg_temp.pub('R', 'I2 500 ml, IA 500 ml', 1, 'l');
select pg_temp.pub('S', 'I3 500 g', 10, 'porcion');
select pg_temp.pub('N4', 'I1 100 g', 100, 'g'); select pg_temp.pub('N3', '@N4 50 g', 100, 'g'); select pg_temp.pub('N2', '@N3 50 g', 100, 'g'); select pg_temp.pub('N1', '@N2 50 g', 100, 'g');
select pg_temp.pub('F01', 'I1 120 g, I2 30 ml, @P 40 g, I4 15 g, I6 - a_gusto', 1, 'porcion');
select pg_temp.pub('F02', 'I2 1.5 oz, IA 100 ml, I2 1 dash');
select pg_temp.pub('F03', 'I3 200 g');
select pg_temp.pub('F04', 'I7 100 g, I6 1 ud');
select pg_temp.pub('F05', 'I6 1 ud');
select pg_temp.pub('F06', 'I1 1 kg', 8, 'porcion');
select pg_temp.pub('F07', '@R 2 cda, I1 50 g');
select pg_temp.pub('F08', 'I1 0.25 kg, I5 10 g');
select pg_temp.pub('F09', '@N1 100 g');
select pg_temp.pub('F10', '@S 2 porcion, I6 3 ud');
select pg_temp.pub('F11', 'I1 500 g, I4 1000 g');
select pg_temp.pub('F12', 'I1 100 g'); select pg_temp.pub('F12', 'I1 200 g');
select pg_temp.pub('F13', 'I2 10 ml'); select pg_temp.pub('F14', 'I1 500 g, IB 200 g');
select pg_temp.pub('G01', 'I1 100 g, I9 10 g'); select pg_temp.pub('G02', 'I1 100 g, I8 10 g'); select pg_temp.pub('G03', 'I1 100 g, IL 10 g'); select pg_temp.pub('G04', 'I1 100 g, @T 10 g');
select pg_temp.pub('G05', 'I1 100 g, @Q 10 ml'); select pg_temp.pub('G07', 'I1 100 g'); select pg_temp.pub('G10', 'I1 100 g, I38 10 g');
select pg_temp.pub('G13', 'I1 100 g, IX 10 g'); select pg_temp.pub('G14', 'I1 100 g, II 10 g'); select pg_temp.pub('G15', 'I1 100 g, IC 10 g'); select pg_temp.pub('G16', 'I9 10 g');
select pg_temp.pub_mal('C1', 'I1 10 g, @C2 10 g', 100, 'g'); select pg_temp.pub_mal('C2', 'I1 10 g, @C1 10 g', 100, 'g'); select pg_temp.pub_mal('G08', 'I1 100 g, @C1 10 g', null, null);
select pg_temp.pub_mal('M5', 'I1 100 g', 100, 'g'); select pg_temp.pub_mal('M4', '@M5 50 g', 100, 'g'); select pg_temp.pub_mal('M3', '@M4 50 g', 100, 'g'); select pg_temp.pub_mal('M2', '@M3 50 g', 100, 'g');
select pg_temp.pub_mal('M1', '@M2 50 g', 100, 'g'); select pg_temp.pub_mal('G09', 'I1 100 g, @M1 10 g', null, null);
select pg_temp.pub_mal('SR', 'I1 100 g', null, null); select pg_temp.pub_mal('G11', 'I1 100 g, @SR 10 g', null, null);
insert into public.inv_receta_retiros (version_id, motivo, hecho_por) select v.id, 'deshacer', pg_temp.k('OW') from public.inv_receta_versiones v where v.receta_id = pg_temp.k('G07') and v.estado = 'publicada';

-- ── lo que revisa el jefe, por sus funciones de verdad (292 y 299): guarda, envía y el dueño publica ──
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values (pg_temp.k('JC'), 'Jefa Ficticia 309', 'cocina', true, 'p309a', pg_temp.k('CK'));
insert into public.inv_jefes_area (employee_id, location_id, area, vigente, marcado_por) values (pg_temp.k('JC'), 'p309a', 'cocina', true, pg_temp.k('OW'));
create temp table _rev309 (n serial, k text, lote uuid, res jsonb) on commit drop;
create function pg_temp.rev(p_k text, p_lin text, p_dudas text default null, p_id uuid default gen_random_uuid()) returns void language plpgsql as $f$
declare lo uuid := gen_random_uuid(); g jsonb; e jsonb; p jsonb;
begin
  g := pg_temp.c('CK', format('public.recetario_jefe_guardar(null, ''cocina'', null, %L::uuid, %L::uuid, ''asi_lo_hacemos'', %L::jsonb, %L::uuid, ''p309a'')', p_id, pg_temp.k(p_k),
    jsonb_build_object('lineas', pg_temp.lineas(p_lin), 'dudas', case when p_dudas is null then '[]'::jsonb else (select jsonb_agg(jsonb_build_object('texto', x)) from unnest(string_to_array(p_dudas, '|')) x) end,
                       'rinde', case when p_k in ('HP', 'HQ') then '{"cantidad": 100, "unidad": "g"}'::jsonb end), public._recetario_fuente(pg_temp.k(p_k), 'p309a')));
  e := pg_temp.c('CK', format('public.recetario_jefe_enviar(null, ''cocina'', null, %L::uuid, ''p309a'')', p_id));
  p := pg_temp.c('OW', format('public.recetario_propuestas_publicar(%L::uuid, ''p309a'', array[%L]::uuid[], ''corrige_error'')', lo, p_id));
  insert into _rev309 (k, lote, res) values (p_k, lo, jsonb_build_object('g', g, 'e', e, 'p', p));
end $f$;
-- el borrador que deja el importador, con sus dudas (248)
insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote) values (pg_temp.k('OW'), 'p309', 'p309');
create function pg_temp.importada(p_k text, p_lin text, p_dudas jsonb, p_publica boolean) returns void language plpgsql as $f$
declare v uuid;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k('OW'), 'role', 'authenticated')::text, true);
  v := public.recetario_version_guardar(pg_temp.k(p_k), null, null, '{"nota_cambio": "Importada de Drive (corrida 1)"}'::jsonb, pg_temp.lineas(p_lin));
  if p_publica then perform public.recetario_version_publicar(v, null); end if;
  perform set_config('request.jwt.claims', '', true);
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, version_id, version_huella, resultado, corrida_id)
  values (pg_temp.k(p_k), 'p309-' || p_k, false, 'x', 'por_completar', p_dudas, '{"lineas": [{"orden": 1, "texto": "Línea ficticia"}]}', v, public._recetario_huella(v), 'creada', (select max(id) from public.inv_receta_import_corridas));
end $f$;
select pg_temp.rev('H01', 'I1 100 g', 'No sé: «Ingrediente X»');
select pg_temp.rev('HP', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.pub('H02', 'I1 100 g, @HP 10 g');
select pg_temp.rev('H03', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.rev('H03', 'I1 100 g, I2 10 ml');
select pg_temp.rev('H04', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.rev('H04', 'I1 120 g');
select pg_temp.rev('H05', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.rev('H05', 'I1 100 g');
select pg_temp.rev('H06', 'I1 100 g', 'No sé: «Ingrediente X»', pg_temp.k('R6'));
select pg_temp.c('OW', format('public.inv_receta_lote_deshacer(%L::uuid)', (select lote from _rev309 where k = 'H06')));
select pg_temp.rev('H06', 'I1 100 g', null, pg_temp.k('R6'));
select pg_temp.importada('H08', 'I1 100 g', '[{"tipo": "subreceta_no_preparacion", "linea": 1, "detalle": "la línea apunta a un plato"}, {"tipo": "alergeno_desconocido", "detalle": "x"}]', true);
select pg_temp.importada('H07', 'I1 100 g', '[{"tipo": "insumo_fuera_glosario", "linea": 1, "detalle": "x"}]', true); select pg_temp.rev('H07', 'I1 100 g');
select pg_temp.importada('H09', 'I1 100 g', '[{"tipo": "insumo_fuera_glosario", "linea": 1, "detalle": "x"}]', false); select pg_temp.rev('H09', 'I1 100 g, I2 10 ml');
select pg_temp.importada('H10', 'I1 100 g', '[{"tipo": "adoptada", "detalle": "x"}]', true);
select pg_temp.importada('H14', 'I1 100 g', '[{"tipo": "subreceta_no_preparacion", "linea": 1, "detalle": "la línea apunta a un plato"}]', false); select pg_temp.rev('H14', 'I1 100 g', 'No sé: «Plato B»');
-- lo que la regla vieja («trae algo más») daba por contestado
select pg_temp.rev('H15', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.rev('H15', 'I7 100 g');
select pg_temp.rev('HQ', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.rev('HQ', 'I7 100 g'); select pg_temp.pub('H16', 'I1 100 g, @HQ 10 g');
select pg_temp.rev('H17', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.pub('H17', 'I1 100 g, I2 10 ml');
select pg_temp.importada('H18', 'I1 100 g', '[{"tipo": "insumo_fuera_glosario", "linea": 1, "detalle": "x"}, {"tipo": "cantidad_invalida", "linea": 1, "detalle": "x"}]', true); select pg_temp.rev('H18', 'I1 100 g, I2 10 ml');
select pg_temp.importada('H19', 'I1 100 g', '[{"tipo": "rinde_dudoso", "detalle": "x"}, {"tipo": "profundidad", "detalle": "x"}, {"tipo": "sin_ingredientes", "detalle": "x"}]', true);
select pg_temp.importada('H20', 'I1 100 g', '[{"tipo": "subreceta_sin_ficha", "linea": 1, "detalle": "sub-receta sin ficha: entra vacía"}]', true);
select pg_temp.importada('H21', 'I1 100 g', '[{"tipo": "subreceta_sin_ficha", "linea": 1, "detalle": "base: la sub-receta no existe"}]', true);
select pg_temp.importada('H22', 'I1 100 g', '[{"tipo": "unidad_desconocida", "linea": 1, "detalle": "x"}]', true); select pg_temp.pub('H22', 'I1 100 g, I2 10 ml');
select pg_temp.rev('H23', 'I1 100 g', 'No sé: «Ingrediente X»'); select pg_temp.rev('H23', 'I1 100 g, I2 10 ml');
select pg_temp.rev('H24', 'I1 100 g', 'No sé: «Ingrediente X»|No sé: «Ingrediente Y»');
select pg_temp.pub('H11', 'I1 - a_gusto, I2 1 dash'); select pg_temp.pub('H12', 'IA 100 ml'); select pg_temp.pub('H13', 'I1 100 g', 2, 'ud');

-- los vínculos, por las funciones de la 298
create function pg_temp.li(p text) returns jsonb language sql as $f$ select pg_temp.c('CO', format('public.inv_insumo_producto_lote(%L::uuid, ''p309a'', %L::jsonb)', gen_random_uuid(), pg_temp.ids(p))) $f$;
create temp table _l309 on commit drop as select pg_temp.li((select jsonb_agg(jsonb_build_object('insumo_id', '{' || i || '}', 'destino', case when ps is null then 'no_se_compra' else 'producto' end, 'productos', ps))::text
  from (values ('I1', '[{"producto_id":"{P1}"}]'::jsonb), ('I2', '[{"producto_id":"{P2}"}]'), ('I3', '[{"producto_id":"{P3}","rendimiento":0.76},{"producto_id":"{P3B}","rendimiento":0.7}]'),
    ('I4', '[{"producto_id":"{P4}","rendimiento":0.8}]'), ('I5', '[{"producto_id":"{P5}","conversion":1.03}]'), ('I6', '[{"producto_id":"{P6}"}]'), ('I7', '[{"producto_id":"{P7}"}]'), ('I8', '[{"producto_id":"{P8}"}]'),
    ('IL', '[{"producto_id":"{PL}"}]'), ('IX', '[{"producto_id":"{PX}"}]'), ('IC', '[{"producto_id":"{PC}","conversion":5}]'), ('I38', '[{"producto_id":"{P3}"},{"producto_id":"{P8}"}]'), ('IB', '[{"producto_id":"{P9}"}]'), ('IA', null)) v(i, ps))) as ins,
  null::jsonb as pos;
update public.inv_productos set activo = true where id = pg_temp.k('PI');
select pg_temp.li('[{"insumo_id":"{II}","destino":"producto","productos":[{"producto_id":"{PI}"}]}]');
update public.inv_productos set activo = false where id = pg_temp.k('PI');
update public.inv_productos set contenido_base = 20 where id = pg_temp.k('PC');       -- cambió después de ligarlo
-- lo que se vende. V12P: dos códigos a la misma ficha con otras porciones; VP: una preparación que rinde en gramos
create temp table _v309 (cod text, ficha text, porc numeric, uds numeric, monto numeric) on commit drop;
insert into _v309 values ('F01', 'F01', 1, 10, 65000), ('F02', 'F02', 1, 4, 14000), ('F03', 'F03', 1, 2, 10000), ('F04', 'F04', 1, 2, 8000), ('F05', 'F05', 1, 5, 9000), ('F06', 'F06', 1, 3, 9000), ('F06M', 'F06', 0.5, 2, 3000),
  ('F06D', 'F06', 2, 1, 5000), ('F07', 'F07', 1, 2, 6000), ('F08', 'F08', 1, 2, 12000), ('F09', 'F09', 1, 1, 1000), ('F10', 'F10', 1, 1, 9000), ('F11', 'F11', 1, 1, 90000), ('F12', 'F12', 1, 1, 5000),
  ('G01', 'G01', 1, 1, 1000), ('G02', 'G02', 1, 1, 1000), ('G03', 'G03', 1, 1, 1000), ('G04', 'G04', 1, 1, 1000), ('G05', 'G05', 1, 1, 1000), ('G06', 'G06', 1, 1, 1000), ('G07', 'G07', 1, 1, 1000), ('G08', 'G08', 1, 0, 0),
  ('G09', 'G09', 1, 0, 0), ('G10', 'G10', 1, 1, 1000), ('G11', 'G11', 1, 1, 1000), ('G13', 'G13', 1, 1, 1000), ('G14', 'G14', 1, 1, 1000), ('G15', 'G15', 1, 1, 1000), ('G16', 'G16', 1, 1, 1000), ('VP', 'P', 1, 0, 0), ('F14', 'F14', 1, 1, 9000),
  ('H01', 'H01', 1, 1, 1000), ('H02', 'H02', 1, 1, 1000), ('H03', 'H03', 1, 1, 1000), ('H04', 'H04', 1, 1, 1000), ('H05', 'H05', 1, 1, 1000), ('H06', 'H06', 1, 1, 1000), ('H07', 'H07', 1, 1, 1000), ('H08', 'H08', 1, 1, 1000), ('H09', 'H09', 1, 1, 1000),
  ('H10', 'H10', 1, 1, 1000), ('H11', 'H11', 1, 1, 1000), ('H12', 'H12', 1, 1, 1000), ('H13', 'H13', 1, 1, 1000), ('H14', 'H14', 1, 1, 1000), ('H15', 'H15', 1, 1, 1000), ('H16', 'H16', 1, 1, 1000), ('H17', 'H17', 1, 1, 1000), ('H18', 'H18', 1, 1, 1000), ('H19', 'H19', 1, 1, 1000), ('H20', 'H20', 1, 1, 1000), ('H21', 'H21', 1, 1, 1000), ('H22', 'H22', 1, 1, 1000), ('H23', 'H23', 1, 1, 1000), ('H24', 'H24', 1, 1, 1000), ('NG', null, 1, 1, 1000), ('SD', null, 1, 1, 1000);
insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p309a', cod, 'VENTA FICTICIA ' || cod, 1, pg_temp.h() - 60, pg_temp.h() from _v309 on conflict do nothing;
update _l309 set pos = pg_temp.c('CO', format('public.inv_receta_pos_lote(%L::uuid, ''p309a'', %L::jsonb)', gen_random_uuid(),
  (select jsonb_agg(case when ficha is null then jsonb_build_object('codigo', cod, 'destino', 'no_gasta') else jsonb_build_object('codigo', cod, 'destino', 'receta', 'receta_id', pg_temp.k(ficha), 'porciones', porc) end) from _v309 where cod <> 'SD')));
create function pg_temp.factura(p_n int, p_dias int, p_estado text default 'C') returns uuid language sql as $f$
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
  values (gen_random_uuid(), 'p309a', 'F309-' || p_n, ((pg_temp.h() - p_dias) + time '20:00') at time zone 'America/Costa_Rica', p_estado, 'salon', 'sistema', false, 'ok') returning id $f$;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia) select t.id, cod, 'VENTA', uds, monto, 1 from (select pg_temp.factura(1, 3) as id) t, _v309 where uds > 0;
-- no cuentan para el precio: 2 en ₡0 (cortesía) · la de hoy · la de hace 31 días · la abierta
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia) select t.id, 'F01', 'VENTA', 2, m, 1
  from (values (pg_temp.factura(2, 3), 0), (pg_temp.factura(3, 0), 90000), (pg_temp.factura(4, 31), 90000), (pg_temp.factura(5, 3, 'X'), 90000)) t(id, m);

-- ── A. Las 10 fichas de la cuenta a mano (PASE-309) ──
select pg_temp.r('A00 la siembra entró entera: 14 ingredientes, 56 códigos y 22 revisiones del jefe', (select (ins->>'ligados')::int = 14 and (pos->>'ligados')::int = 56 from _l309)
  and (select count(*) = 22 and bool_and(res->'p'->'filas'->0->>'resultado' in ('publicada', 'sin_cambios')) from _rev309), (select left((select jsonb_agg(res) from _rev309)::text || ins::text || pos::text, 1500) from _l309));
create function pg_temp.a(p_cod text, p_costo numeric, p_precio numeric) returns boolean language sql as $f$
  select x->>'estado' = 'completo' and pg_temp.cerca((x->>'costo')::numeric, p_costo) and (x->>'precio')::numeric = p_precio and x->>'al_menos' is null and x->'faltan' = '[]'::jsonb
     and abs((x->>'pct_costo')::numeric - p_costo / p_precio) < 0.0002 and abs((x->>'margen')::numeric - (p_precio - p_costo)) < 0.02 from pg_temp.f(pg_temp.costos(), p_cod) x $f$;
select pg_temp.r('A' || cod || ' costo ' || costo, pg_temp.a(cod, costo, precio), pg_temp.f(pg_temp.costos(), cod)::text)
  from (values ('F01', 1875.08, 6500), ('F02', 157.50, 3500), ('F03', 1543.62, 5000), ('F04', 900, 4000), ('F05', 700, 1800), ('F06', 1000, 3000), ('F07', 452.50, 3000), ('F08', 2040, 6000), ('F09', 100, 1000), ('F10', 2871.81, 9000),
               ('F06M', 500, 1500), ('F06D', 2000, 5000)) v(cod, costo, precio);
select pg_temp.r('A20 vendidos sin las cortesías, que van aparte; 10 cobradas y 2 en ₡0', (x->>'vendidos')::numeric = 10 and (x->>'cortesias')::numeric = 2, x::text) from pg_temp.f(pg_temp.costos(), 'F01') x;
select pg_temp.r('A21 estimado: F04 dice cuáles (sin compras en 90 días, a mano); F01 no', pg_temp.f(c, 'F04')->'estimados' = '["Ingrediente Ficticio I6 309", "Ingrediente Ficticio I7 309"]'::jsonb and pg_temp.f(c, 'F01')->'estimados' = '[]'::jsonb) from pg_temp.costos() c;

-- ── B. Lo que falta: nunca un total, ni %, ni margen; «al menos» con lo que se sabe ──
create function pg_temp.b(p_cod text, p_tipo text, p_k text, p_al_menos numeric default 800) returns boolean language sql as $f$
  select coalesce(pg_temp.falta(x, p_tipo, p_k) and (x->>'al_menos')::numeric is not distinct from p_al_menos, false) from pg_temp.f(pg_temp.costos(), p_cod) x $f$;
select pg_temp.r('B' || cod || ' ' || tipo, pg_temp.b(cod, tipo, k, m), pg_temp.f(pg_temp.costos(), cod)::text)
  from (values ('G01', 'ingrediente_sin_producto', 'I9', 800), ('G02', 'producto_sin_costo', 'P8', 800), ('G03', 'falta_conversion', 'PL', 800), ('G04', 'sin_publicar', 'T', 800), ('G05', 'preparacion_otra_medida', 'Q', 800),
    ('G06', 'sin_publicar', 'G06', null), ('G07', 'sin_publicar', 'G07', null), ('G08', 'ciclo', 'C1', 808.80), ('G09', 'muchos_niveles', 'M5', 800), ('G10', 'producto_sin_costo', 'P8', 800), ('G11', 'preparacion_sin_rinde', 'SR', 800),
    ('G13', 'producto_sin_contenido', 'PX', 800), ('G14', 'producto_inactivo', 'PI', 800), ('G15', 'cambio_de_medida', 'PC', 800), ('G16', 'ingrediente_sin_producto', 'I9', null),
    ('H01', 'duda_del_jefe', 'H01', 800), ('H02', 'duda_del_jefe', 'HP', 880), ('H04', 'duda_del_jefe', 'H04', 960), ('H05', 'duda_del_jefe', 'H05', 800), ('H07', 'linea_sin_cargar', 'H07', 800), ('H08', 'linea_sin_cargar', 'H08', 800),
    ('H03', 'duda_del_jefe', 'H03', 835), ('H15', 'duda_del_jefe', 'H15', 200), ('H16', 'duda_del_jefe', 'HQ', 820), ('H17', 'duda_del_jefe', 'H17', 835), ('H18', 'linea_sin_cargar', 'H18', 835), ('H21', 'linea_sin_cargar', 'H21', 800),
    ('H22', 'linea_sin_cargar', 'H22', 835), ('H23', 'duda_del_jefe', 'H23', 835), ('H24', 'duda_del_jefe', 'H24', 800),
    ('H11', 'nada_se_costea', 'H11', null), ('H13', 'sin_porciones', 'H13', null), ('H14', 'duda_del_jefe', 'H14', 800)) v(cod, tipo, k, m);
select pg_temp.r('B' || cod || ' completa: ' || q, pg_temp.a(cod, costo, 1000), pg_temp.f(pg_temp.costos(), cod)::text)
  from (values ('H06', 800, 'se deshizo, el jefe la contestó y se publicó de nuevo'), ('H09', 835, 'el jefe revisó lo que la importación dejó afuera'),
               ('H10', 800, 'la importación no dejó nada afuera'), ('H19', 800, 'rinde dudoso, profundidad y sin ingredientes no son una línea afuera'), ('H20', 800, 'la sub-receta sin ficha entró vacía: la línea está')) v(cod, costo, q);
create function pg_temp.agua() returns boolean language sql as $f$ select x->>'estado' = 'completo' and (x->>'costo')::numeric = 0 from pg_temp.f(pg_temp.costos(), 'H12') x $f$;
select pg_temp.r('BH12 solo lleva algo que no se compra: ₡0 por decisión, completa', pg_temp.agua());
select pg_temp.r('B18 el motivo trae el detalle: la duda en palabras, cuántas líneas, qué rinde', d->0 = '"No sé: «Ingrediente X»"' and d->1 = '"línea 2: «Línea ficticia»"' and d->2 = '"2 ud"', d::text)
  from (select jsonb_agg(pg_temp.f(c, cod)->'faltan'->0->'detalle' order by cod) d from pg_temp.costos() c, unnest(array['H01', 'H08', 'H13']) cod) z;
select pg_temp.r('BVP una preparación que rinde en gramos se vende: no se sabe cuánto es una porción', pg_temp.falta(x, 'sin_porciones', 'P') and x->>'al_menos' is null, x::text) from pg_temp.f(pg_temp.costos(), 'VP') x;
create function pg_temp.cob() returns boolean language sql as $f$
  select abs((pg_temp.costos()->'cobertura'->>'con_costo_confiable')::numeric + (select coalesce(sum((x->>'pct_venta')::numeric), 0) from jsonb_array_elements(pg_temp.costos()->'filas') x
                where x->>'estado' = 'incompleto' and not exists (select 1 from jsonb_array_elements(x->'faltan') f where f->>'tipo' not in ('duda_del_jefe', 'linea_sin_cargar', 'nada_se_costea', 'sin_porciones')))
              - (pg_temp.c('CO', 'public.inv_recetas_salud(''p309a'')')->'metrica'->>'con_costo_confiable')::numeric) < 0.002
     and (pg_temp.costos()->'cobertura'->>'sin_decidir')::int = 1 $f$;
select pg_temp.r('B20 la cobertura = la de Salud (298) menos las ventas que solo frenan los motivos que Salud no mira', pg_temp.cob(), (pg_temp.costos()->'cobertura')::text);
select pg_temp.r('B21 una ficha publicada que nadie ligó sale sin código, con su costo y sin precio', exists (select 1 from jsonb_array_elements(pg_temp.costos()->'filas') x
  where x->>'codigo' is null and x->>'receta_id' = pg_temp.k('F13')::text and (x->>'costo')::numeric = 35 and x->>'precio' is null and x->>'pct_costo' is null));

-- ── K. Una duda no se adivina: se cierra ──
create function pg_temp.duda(p_cod text, p_n int default 0, p_l text default 'p309a') returns jsonb language sql as $f$
  select x from (select x, row_number() over () - 1 as n from jsonb_array_elements(pg_temp.f(pg_temp.costos('CO', null, null, p_l), p_cod)->'faltan') x where x->>'clave' is not null) z where n = p_n $f$;
create function pg_temp.cerrar(p_u text, p_d jsonb, p_resp text, p_l text default 'p309a') returns jsonb language sql as $f$
  select pg_temp.c(p_u, format('public.inv_receta_duda_cerrar(%L, %L::uuid, %L, %L)', p_l, p_d->>'id', p_d->>'clave', p_resp)) $f$;
create function pg_temp.reabrir(p_u text, p_cierre text, p_l text default 'p309a') returns jsonb language sql as $f$ select pg_temp.c(p_u, format('public.inv_receta_duda_reabrir(%L, %L::uuid)', p_l, p_cierre)) $f$;
create function pg_temp.sin_rastro(p_sql text) returns boolean language plpgsql as $f$
declare v boolean;
begin
  begin execute 'select (' || p_sql || ')' into v; raise exception 'SR'; exception when others then if sqlerrm <> 'SR' then raise; end if; end;
  return coalesce(v, false);
end $f$;
create function pg_temp.k01() returns boolean language plpgsql as $f$
declare r jsonb; d jsonb; b boolean;
begin
  r := pg_temp.cerrar('CO', pg_temp.duda('H03'), 'ya_se_agrego');
  d := pg_temp.fi(pg_temp.costos('MA', null, 'H03'), 'H03')->'cerradas';
  b := r->>'resultado' = 'cerrada' and pg_temp.a('H03', 835, 1000) and jsonb_array_length(d) = 1 and d->0->>'respuesta' = 'ya_se_agrego' and d->0->>'por' = 'Ficticio CO' and d->0->>'cierre' = r->>'cierre'
       and d->0->>'en' is not null and d->0->>'detalle' = 'No sé: «Ingrediente X»';
  r := pg_temp.reabrir('OW', r->>'cierre');
  return b and r->>'resultado' = 'reabierta' and pg_temp.b('H03', 'duda_del_jefe', 'H03', 835) and pg_temp.fi(pg_temp.costos('CO', null, 'H03'), 'H03')->'cerradas' = '[]'::jsonb
     and exists (select 1 from public.inv_receta_duda_cierres c where c.receta_id = pg_temp.k('H03') and c.cerrada_por = pg_temp.k('CO') and c.reabierta_por = pg_temp.k('OW'));
end $f$;
select pg_temp.r('K01 «Ya se agregó» la completa, con quién y cuándo; reabrir la vuelve a frenar y no borra el rastro', pg_temp.sin_rastro('pg_temp.k01()'));
create function pg_temp.k02() returns boolean language plpgsql as $f$
begin
  perform pg_temp.cerrar('OW', pg_temp.duda('H05'), 'no_lleva');
  if not pg_temp.a('H05', 800, 1000) then return false; end if;
  perform pg_temp.pub('H05', 'I1 130 g'); perform pg_temp.rev('H05', 'I1 140 g');
  return pg_temp.a('H05', 1120, 1000);
end $f$;
select pg_temp.r('K02 «No lleva»: un toque alcanza, también para las versiones que vengan', pg_temp.sin_rastro('pg_temp.k02()'));
create function pg_temp.k03() returns boolean language sql as $f$ select pg_temp.cerrar('OW', pg_temp.duda('H02'), 'no_lleva')->>'resultado' = 'cerrada' $f$;
create function pg_temp.k03b() returns boolean language plpgsql as $f$ begin return pg_temp.k03() and pg_temp.a('H02', 880, 1000); end $f$;
select pg_temp.r('K03 la duda de una preparación se cierra desde el plato que la lleva', pg_temp.sin_rastro('pg_temp.k03b()'));
create function pg_temp.k04() returns boolean language plpgsql as $f$
declare d jsonb := pg_temp.duda('H01'); a jsonb; b jsonb; c jsonb; e jsonb; g jsonb; h jsonb; i jsonb; n int;
begin
  a := pg_temp.cerrar('CO', d, 'no_lleva'); b := pg_temp.cerrar('CO', d, 'no_lleva'); c := pg_temp.cerrar('OW', d, 'ya_se_agrego');
  select count(*) into n from public.inv_receta_duda_cierres;
  e := pg_temp.reabrir('OW', a->>'cierre'); g := pg_temp.reabrir('OW', a->>'cierre');
  h := pg_temp.cerrar('OW', d, 'ya_se_agrego'); i := pg_temp.reabrir('CO', a->>'cierre');      -- un «reabrir» atrasado
  return a->>'resultado' = 'cerrada' and b->>'resultado' = 'ya_estaba' and b->>'cierre' = a->>'cierre' and c->>'resultado' = 'ya_contestada' and c->>'respuesta' = 'no_lleva' and c->>'por' = 'Ficticio CO' and n = 1
     and e->>'resultado' = 'reabierta' and g->>'resultado' = 'ya_estaba' and h->>'resultado' = 'cerrada' and i->>'resultado' = 'ya_estaba' and pg_temp.a('H01', 800, 1000);
end $f$;
select pg_temp.r('K04 un toque de más no cambia nada; el segundo no pisa al primero y recibe qué dijo; un reabrir atrasado no reabre lo nuevo', pg_temp.sin_rastro('pg_temp.k04()'));
create function pg_temp.k05() returns boolean language plpgsql as $f$
declare d jsonb := pg_temp.duda('H01'); a jsonb; u text; b boolean;
begin
  b := pg_temp.costos('MA')->>'cierra_dudas' = 'false' and pg_temp.costos('CO')->>'cierra_dudas' = 'true' and pg_temp.costos('OW')->>'cierra_dudas' = 'true'
       and pg_temp.f(pg_temp.costos('MA'), 'H01')->'faltan'->0->>'detalle' = 'No sé: «Ingrediente X»';
  foreach u in array array['MA', 'MB', 'CK', 'SA', 'CJ', 'XX', null] loop b := b and coalesce(left(pg_temp.cerrar(u, d, 'no_lleva')->>'error', 5) = '42501', false); end loop;
  a := pg_temp.cerrar('CO', d, 'no_lleva');
  foreach u in array array['MA', 'MB', 'CK', 'SA', 'CJ', 'XX', null] loop b := b and coalesce(left(pg_temp.reabrir(u, a->>'cierre')->>'error', 5) = '42501', false); end loop;
  return b and a->>'resultado' = 'cerrada' and pg_temp.a('H01', 800, 1000);
end $f$;
select pg_temp.r('K05 el manager ve la duda y no la cierra ni la reabre; cocina, salonero, cajero, otro local, inactivo y anon: 42501', pg_temp.sin_rastro('pg_temp.k05()'));
create function pg_temp.k06() returns boolean language plpgsql as $f$
declare d jsonb := pg_temp.duda('H01'); a jsonb; begin
  a := pg_temp.cerrar('CO', d, 'no_lleva');
  return (select bool_and(coalesce(left(x->>'error', 5) = '22023', false)) from unnest(array[
      pg_temp.cerrar('OW', d || '{"clave": "jefe:inventada"}', 'no_lleva'), pg_temp.cerrar('OW', d || jsonb_build_object('id', pg_temp.k('F01')), 'no_lleva'), pg_temp.cerrar('OW', pg_temp.duda('H05'), 'quizas'),
      pg_temp.cerrar('OW', pg_temp.duda('H05'), null), pg_temp.cerrar('OW', d - 'id', 'no_lleva'), pg_temp.reabrir('OW', gen_random_uuid()::text)]) x)
    and (select count(*) = 1 from public.inv_receta_duda_cierres);
end $f$;
select pg_temp.r('K06 una duda que no existe, de otra ficha o una respuesta rara: 22023 y no se guarda nada', pg_temp.sin_rastro('pg_temp.k06()'));
create function pg_temp.k06b() returns boolean language sql as $f$
  select left(pg_temp.reabrir('OW', pg_temp.cerrar('OW', pg_temp.duda('H01'), 'no_lleva')->>'cierre', 'p309b')->>'error', 5) in ('22023', '42501') and pg_temp.c('MA', format('public.inv_receta_duda_reabrir(''p309b'', %L::uuid)', gen_random_uuid()))->>'error' like '42501%' $f$;
select pg_temp.r('K07 el cierre de un local no se reabre desde otro', pg_temp.sin_rastro('pg_temp.k06b()'));
create function pg_temp.candado(p_sql text) returns boolean language plpgsql as $f$ begin execute p_sql; return false; exception when insufficient_privilege then return true; end $f$;
create function pg_temp.k08() returns boolean language plpgsql as $f$
declare a jsonb := pg_temp.cerrar('OW', pg_temp.duda('H01'), 'no_lleva');
begin
  return a->>'resultado' = 'cerrada' and left(pg_temp.c('OW', '(select count(*) from public.inv_receta_duda_cierres)')->>'error', 5) = '42501'
     and (select relrowsecurity from pg_class where oid = 'public.inv_receta_duda_cierres'::regclass) and not exists (select 1 from pg_policies where tablename = 'inv_receta_duda_cierres')
     and not exists (select 1 from information_schema.role_table_grants where table_name = 'inv_receta_duda_cierres' and grantee in ('anon', 'authenticated', 'PUBLIC'))
     and pg_temp.candado('delete from public.inv_receta_duda_cierres') and pg_temp.candado('update public.inv_receta_duda_cierres set respuesta = ''ya_se_agrego''') and pg_temp.candado('truncate public.inv_receta_duda_cierres');
end $f$;
select pg_temp.r('K08 la tabla: RLS sin políticas ni grants; ni el dueño de la base borra, cambia o vacía lo contestado', pg_temp.sin_rastro('pg_temp.k08()'));
create function pg_temp.k09() returns boolean language plpgsql as $f$
begin
  if pg_temp.cerrar('OW', pg_temp.duda('H23'), 'ya_se_agrego')->>'resultado' <> 'cerrada' or not pg_temp.a('H23', 835, 1000) then return false; end if;
  perform pg_temp.c('OW', format('public.inv_receta_lote_deshacer(%L::uuid)', (select lote from _rev309 where k = 'H23' order by n desc limit 1)));
  if not pg_temp.b('H23', 'duda_del_jefe', 'H23', 800) then return false; end if;      -- volvió la versión sin eso: la duda también
  return pg_temp.cerrar('OW', pg_temp.duda('H23'), 'no_lleva')->>'resultado' = 'cerrada' and pg_temp.a('H23', 800, 1000);
end $f$;
select pg_temp.r('K09 «Ya se agregó» y después se deshace esa versión: la duda vuelve, y se puede contestar de nuevo', pg_temp.sin_rastro('pg_temp.k09()'));
-- «Ya se agregó» en la versión 2, se deshace la 2 y el jefe manda otra cosa con la misma revisión (la 3)
create function pg_temp.deshecha(p_resp text) returns uuid language plpgsql as $f$
declare u record;
begin
  perform pg_temp.cerrar('OW', pg_temp.duda('H23'), p_resp);
  select lote, (res->'g'->>'id')::uuid as id into u from _rev309 where k = 'H23' order by n desc limit 1;
  perform pg_temp.c('OW', format('public.inv_receta_lote_deshacer(%L::uuid)', u.lote));
  return u.id;
end $f$;
create function pg_temp.k15() returns boolean language plpgsql as $f$
begin
  perform pg_temp.rev('H23', 'I1 110 g', null, pg_temp.deshecha('ya_se_agrego'));
  if not pg_temp.b('H23', 'duda_del_jefe', 'H23', 880) or pg_temp.fi(pg_temp.costos('CO', null, 'H23'), 'H23')->>'version' <> '3' then return false; end if;
  if pg_temp.cerrar('CO', pg_temp.duda('H23'), 'ya_se_agrego')->>'resultado' <> 'cerrada' then return false; end if;
  return pg_temp.a('H23', 880, 1000) and (select count(*) = 2 and count(*) filter (where reabierta_en is null) = 1 from public.inv_receta_duda_cierres);
end $f$;
select pg_temp.r('K15 «Ya se agregó», se deshace esa versión y la siguiente sale sin eso: sigue incompleta, y se puede volver a cerrar', pg_temp.sin_rastro('pg_temp.k15()'));
create function pg_temp.k16() returns boolean language plpgsql as $f$
begin
  perform pg_temp.rev('H23', 'I1 100 g, I2 10 ml', null, pg_temp.deshecha('ya_se_agrego'));
  return exists (select 1 from public.inv_receta_retiros t join public.inv_receta_versiones v on v.id = t.version_id where v.receta_id = pg_temp.k('H23') and t.motivo = 'deshacer' and t.anulado_en is not null)
     and pg_temp.a('H23', 835, 1000) and (select count(*) = 1 from public.inv_receta_duda_cierres);
end $f$;
select pg_temp.r('K16 si la versión deshecha vuelve a valer, su «Ya se agregó» también', pg_temp.sin_rastro('pg_temp.k16()'));
create function pg_temp.k17() returns boolean language plpgsql as $f$
begin perform pg_temp.rev('H23', 'I1 110 g', null, pg_temp.deshecha('no_lleva')); return pg_temp.a('H23', 880, 1000); end $f$;
select pg_temp.r('K17 «No lleva» sigue valiendo aunque se deshaga la versión', pg_temp.sin_rastro('pg_temp.k17()'));
create function pg_temp.k10() returns boolean language plpgsql as $f$
begin
  perform pg_temp.cerrar('OW', pg_temp.duda('H01'), 'no_lleva');
  perform pg_temp.rev('H01', 'I1 110 g', 'No sé: «Ingrediente X»');
  return pg_temp.b('H01', 'duda_del_jefe', 'H01', 880) and jsonb_array_length(pg_temp.f(pg_temp.costos(), 'H01')->'faltan') = 1;
end $f$;
select pg_temp.r('K10 la misma duda en una revisión nueva del jefe es otra duda', pg_temp.sin_rastro('pg_temp.k10()'));
create function pg_temp.k11() returns boolean language plpgsql as $f$
begin
  if jsonb_array_length(pg_temp.f(pg_temp.costos(), 'H24')->'faltan') <> 2 then return false; end if;
  perform pg_temp.cerrar('OW', pg_temp.duda('H24', 0), 'no_lleva');
  if not pg_temp.b('H24', 'duda_del_jefe', 'H24', 800) or jsonb_array_length(pg_temp.f(pg_temp.costos(), 'H24')->'faltan') <> 1 then return false; end if;
  perform pg_temp.cerrar('OW', pg_temp.duda('H24', 0), 'ya_se_agrego');
  return pg_temp.a('H24', 800, 1000);
end $f$;
select pg_temp.r('K11 dos dudas: cerrar una deja la otra; con las dos, completa', pg_temp.sin_rastro('pg_temp.k11()'));
create function pg_temp.k12() returns boolean language plpgsql as $f$
begin
  perform pg_temp.cerrar('OW', pg_temp.duda('H18'), 'ya_se_agrego');
  if not pg_temp.a('H18', 835, 1000) then return false; end if;
  update public.inv_receta_importacion set fuente = '{"lineas": [{"orden": 1, "texto": "Otra línea ficticia"}]}' where receta_id = pg_temp.k('H18');
  return pg_temp.b('H18', 'linea_sin_cargar', 'H18', 835);
end $f$;
select pg_temp.r('K12 la línea de Drive se cierra igual; si su texto cambia, es otra duda y se abre', pg_temp.sin_rastro('pg_temp.k12()'));
create function pg_temp.k13() returns boolean language plpgsql as $f$
declare v uuid[] := array[public._recetario_vigente(pg_temp.k('H01'), 'p309a', pg_temp.h())];
begin
  perform pg_temp.cerrar('OW', pg_temp.duda('H01'), 'no_lleva');
  return (select count(*) = 1 and bool_and(cierre is not null) from public._recetario_dudas('p309a', v)) and (select count(*) = 1 and bool_and(cierre is null) from public._recetario_dudas('p309b', v));
end $f$;
select pg_temp.r('K13 lo que contestó un local no vale para el otro', pg_temp.sin_rastro('pg_temp.k13()'));
create function pg_temp.k14() returns boolean language sql as $f$ select pg_temp.f(pg_temp.costos('MA'), 'H08')->'faltan'->0->>'detalle' = 'línea 2' and pg_temp.costos('MA', null, 'H08')::text !~ 'Línea ficticia' $f$;
select pg_temp.r('K14 de una línea de Drive el manager ve el número, no el texto', pg_temp.k14());

-- ── C. De dónde sale cada colón ──
select pg_temp.r('C01 el detalle de F01 trae sus líneas y las preparaciones P y Q, y las líneas suman el total', jsonb_array_length(d->'fichas') = 3 and d->'fichas'->0->>'id' = pg_temp.k('F01')::text
  and (select array_agg(l->>'estado' order by (l->>'orden')::int) from jsonb_array_elements(pg_temp.fi(d, 'F01')->'lineas') l) = array['ok', 'ok', 'ok', 'ok', 'no_costea']
  and (select array_agg(round((l->>'costo')::numeric)) filter (where l->>'costo' is not null) from (select l from jsonb_array_elements(pg_temp.fi(d, 'F01')->'lineas') l order by (l->>'orden')::int) z) = array[960, 105, 210, 600]::numeric[]
  and abs((select sum((l->>'costo')::numeric) from jsonb_array_elements(pg_temp.fi(d, 'F01')->'lineas') l) - (pg_temp.f(d, 'F01')->>'costo')::numeric) < 0.03
  and pg_temp.cerca((pg_temp.fi(d, 'P')->>'tanda')::numeric, 4726.87) and (pg_temp.fi(d, 'P')->>'rinde')::numeric = 900 and (pg_temp.fi(d, 'Q')->>'tanda')::numeric = 1600, d::text) from pg_temp.costos('CO', null, 'F01') d;
select pg_temp.r('C02 el producto dice su costo, de qué sale, cuántas compras y cuánto se aprovecha', p @> '{"referencia": 32000, "fuente": "promedio_90", "compras": 1, "aprovecha": 0.8, "contenido": 1000}'::jsonb, p::text)
  from (select l->'productos'->0 as p from jsonb_array_elements(pg_temp.fi(pg_temp.costos('CO', null, 'F01'), 'F01')->'lineas') l where l->>'orden' = '3') z;
select pg_temp.r('C03 una línea que falta no lleva costo; agua: ₡0 por decisión', exists (select 1 from jsonb_array_elements(pg_temp.fi(pg_temp.costos('CO', null, 'G01'), 'G01')->'lineas') l where l->>'estado' = 'incompleto' and l->>'costo' is null and l->>'al_menos' is null)
  and exists (select 1 from jsonb_array_elements(pg_temp.fi(pg_temp.costos('CO', null, 'F02'), 'F02')->'lineas') l where l->>'estado' = 'no_se_compra' and (l->>'costo')::numeric = 0));
select pg_temp.r('C04 una ficha que no existe: 22023', left(pg_temp.c('CO', 'public.inv_receta_costos(''p309a'', null, gen_random_uuid())')->>'error', 5) = '22023');

-- ── D. Subió, y el costo a una fecha ──
create function pg_temp.sub(p_cod text) returns text language sql as $f$ select x->>'subio' from pg_temp.f(pg_temp.costos(), p_cod) x $f$;
create function pg_temp.d01() returns boolean language sql as $f$
  select pg_temp.sub('F01') = 'true' and pg_temp.sub('F07') = 'true' and pg_temp.sub('F06') = 'true' and pg_temp.sub('F09') = 'false' and pg_temp.sub('F11') = 'false' and pg_temp.sub('F03') = 'false' $f$;
select pg_temp.r('D01 subió: +₡120 y +6,8 % sí; justo ₡50 sí; +₡12,50 (14 %) no; +₡500 (1,1 %) no; sin cambio no', pg_temp.d01());
select pg_temp.r('D02 dice qué subió, de cuánto a cuánto y cuánto por plato', pg_temp.cerca((x->>'costo_antes')::numeric, 1755.08) and x->'subas' = jsonb_build_array(jsonb_build_object('ingrediente_id', pg_temp.k('I1'), 'colones', 120.00))
  and jsonb_array_length(c->'subas') = 1 and c->'subas'->0->'productos' = '[{"nombre": "Producto Ficticio P1", "unidad": "paquete", "antes": 7000.00, "ahora": 8000.00}]'::jsonb and c->'subas'->0->'fichas' ? pg_temp.k('F08')::text, (c->'subas')::text)
  from pg_temp.costos() c cross join lateral pg_temp.f(c, 'F01') x;
create function pg_temp.d03() returns boolean language sql as $f$ select (pg_temp.f(pg_temp.costos('CO', pg_temp.h() - 30), 'F12')->>'costo')::numeric = 700 and (pg_temp.f(pg_temp.costos(), 'F12')->>'costo')::numeric = 1600 $f$;
select pg_temp.r('D03 la versión vieja conserva su costo (100 g a ₡7); hoy vale la nueva (200 g a ₡8)', pg_temp.d03());
select pg_temp.r('D04 si la ficha cambió se avisa, y la suba compara la misma ficha (1 400 → 1 600)', x->>'ficha_cambio' = 'true' and (x->>'costo_antes')::numeric = 1400 and pg_temp.f(pg_temp.costos(), 'F01')->>'ficha_cambio' = 'false') from pg_temp.f(pg_temp.costos(), 'F12') x;
create function pg_temp.d05() returns boolean language plpgsql as $f$
begin perform pg_temp.compra('P2', 0, 8, 5250); return (pg_temp.f(pg_temp.costos(), 'F02')->>'costo')::numeric = 236.25 and pg_temp.fi(pg_temp.costos('CO', null, 'F02'), 'F02')->>'version' = '1'; end $f$;
select pg_temp.r('D05 cambia el costo de un producto y cambia el plato sin tocar la ficha (157,50 → 236,25)', pg_temp.sin_rastro('pg_temp.d05()'));
create function pg_temp.d06() returns boolean language plpgsql as $f$
begin update public.inv_productos set costo_manual = 900, costo_manual_en = now() - interval '2 days' where id = pg_temp.k('P6'); return pg_temp.f(pg_temp.costos(), 'F05')->>'costo_antes' is null and pg_temp.f(pg_temp.costos(), 'F05')->'sin_antes' = '["Ingrediente Ficticio I6 309"]'::jsonb and pg_temp.f(pg_temp.costos(), 'F05')->>'costo' = '900.00'; end $f$;
select pg_temp.r('D06 un costo a mano cargado hace 2 días no se compara con hace 30: no se inventa una suba', pg_temp.sin_rastro('pg_temp.d06()'));
create function pg_temp.d10() returns boolean language sql as $f$ select pg_temp.falta(pg_temp.f(pg_temp.costos('CO', pg_temp.h() - 110), 'F05'), 'costo_a_mano_posterior', 'P6') and pg_temp.f(pg_temp.costos('CO', pg_temp.h() - 30), 'F05')->>'costo' = '700.00' $f$;
select pg_temp.r('D10 un día anterior a la carga a mano: no se sabe (nunca el valor de hoy); un día posterior: sí', pg_temp.d10());
create function pg_temp.d11() returns boolean language sql as $f$
  select x->>'subio' = 'true' and x->'subas' = jsonb_build_array(jsonb_build_object('ingrediente_id', pg_temp.k('I1'), 'colones', 500.00)) and (x->>'bajo')::numeric = 200 and x->'bajaron' = '["Ingrediente Ficticio IB 309"]'::jsonb
     and (x->>'costo')::numeric - (x->>'costo_antes')::numeric = 300 from pg_temp.f(pg_temp.costos(), 'F14') x $f$;
select pg_temp.r('D11 subió 500 y bajó 200: neto 300, y se dice qué bajó', pg_temp.d11(), pg_temp.f(pg_temp.costos(), 'F14')::text);
select pg_temp.r('D07 una fecha futura: 22023', left(pg_temp.costos('CO', pg_temp.h() + 1)->>'error', 5) = '22023');
-- el contrato con las dos copias de la regla: si alguien cambia inv_costos o inv_consumo_real, esto cae
create function pg_temp.igual_costos(p_local text) returns boolean language sql as $f$
  select not exists (
    select 1 from jsonb_array_elements(pg_temp.c('OW', format('public.inv_costos(%L)', p_local))->'productos') x
      full join (select * from public._inv_costos_a_fecha(p_local, pg_temp.h(), array(select id from public.inv_productos where location_id = p_local))) y on y.producto_id = (x->>'id')::uuid
     where (x->>'referencia')::numeric is distinct from y.referencia or x->>'fuente' is distinct from y.fuente or (x->>'compras_90')::bigint is distinct from y.compras) $f$;
select pg_temp.r('D08 _inv_costos_a_fecha(hoy) = inv_costos, producto por producto', pg_temp.igual_costos('p309a') and pg_temp.igual_costos('santa-teresa'));
insert into public.inv_lugares (id, location_id, area, nombre, creado_por) values (pg_temp.k('LU'), 'p309a', 'cocina', 'Cámara 309', pg_temp.k('OW'));
insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, activo, por, orden) select 'p309a', pg_temp.k('LU'), pg_temp.k(k), true, pg_temp.k('OW'), n::int from unnest(array['P1', 'P2', 'P3', 'P4', 'P6', 'P7', 'P8']) with ordinality u(k, n);
create function pg_temp.igual_consumo() returns boolean language sql as $f$
  select count(*) = 7 and bool_and((x->>'costo')::numeric is not distinct from y.referencia and x->>'costo_fuente' is not distinct from y.fuente)
    from jsonb_array_elements(pg_temp.c('OW', format('public.inv_consumo_real(''p309a'', ''cocina'', %L::date, %L::date)', pg_temp.h() - 60, pg_temp.h() - 30))->'productos') x
    left join public._inv_costos_a_fecha('p309a', pg_temp.h() - 30, array(select id from _k309)) y on y.producto_id = (x->>'producto_id')::uuid $f$;
select pg_temp.r('D09 _inv_costos_a_fecha(hace 30 días) = el costo que usa inv_consumo_real a esa fecha', pg_temp.igual_consumo());

-- ── E. Permisos con el JWT de cada rol ──
create function pg_temp.nada(p_k text, p_l text default 'p309a') returns boolean language sql as $f$
  select x ? 'error' and left(x->>'error', 5) = '42501' and x->>'error' !~ '\d{6}|₡|Ficticio' and (select count(*) from jsonb_object_keys(x)) = 1 from pg_temp.costos(p_k, null, 'F01', p_l) x $f$;
select pg_temp.r('E01 dueño, contador y manager de ese local lo ven igual (salvo quién cierra una duda y el texto de Drive)', pg_temp.costos('OW') = pg_temp.costos('CO') and (pg_temp.costos('MA') - 'cierra_dudas')::text = regexp_replace((pg_temp.costos('CO') - 'cierra_dudas')::text, 'línea (\d+): «[^»]*»', 'línea \1', 'g') and jsonb_array_length(pg_temp.costos('MA')->'filas') > 25);
select pg_temp.r('E02 ' || q || ': 42501 y nada más', pg_temp.nada(k)) from (values ('CK', 'cocina'), ('SA', 'salonero'), ('CJ', 'cajero'), ('MB', 'manager de otro local'), ('XX', 'manager con la cuenta inactiva'), (null, 'anon')) v(k, q);
select pg_temp.r('E03 el manager de A no ve B; sin local, 42501; nadie con sesión llama a las internas', left(pg_temp.c('OW', format('(select count(*) from public._recetario_dudas(''p309a'', array[%L]::uuid[]))', pg_temp.k('H01')))->>'error', 5) = '42501' and pg_temp.nada('MA', 'p309b') and pg_temp.nada('MA', null) and pg_temp.nada('OW', null)
  and left(pg_temp.c('OW', format('(select count(*) from public._inv_costos_a_fecha(''p309a'', current_date, array[%L]::uuid[]))', pg_temp.k('P1')))->>'error', 5) = '42501');
select pg_temp.r('E04 ni proveedor ni persona en la respuesta', (pg_temp.costos('CO', null, 'F01')::text || pg_temp.costos()::text) !~* 'prov-309|proveedor|creado_por|empleado');
select pg_temp.r('E05 solo lectura: las tres son STABLE', (select count(*) from pg_proc where oid in ('public._recetario_dudas(text,uuid[])'::regprocedure, 'public.inv_receta_costos(text,date,uuid)'::regprocedure, 'public._inv_costos_a_fecha(text,date,uuid[])'::regprocedure) and provolatile = 's') = 3);

-- ── M. Mutaciones: cada chequeo es verdadero sin mutar (M0) y falso con la función rota ──
create temp table _c309 (mut text, fn text, de text[], a text[], chequeo text) on commit drop;
insert into _c309 values
 ('m01 línea sin producto como cero', 'C', array['where not exists (select 1 from ic where ic.insumo_id = u.insumo_id)'], array['where false'], 'pg_temp.b(''G01'', ''ingrediente_sin_producto'', ''I9'')'),
 ('m02 onza a 29,57', 'public._recetario_unidad(text)', array['(''oz'', ''ml'', 30)'], array['(''oz'', ''ml'', 29.57)'], 'pg_temp.a(''F02'', 157.5, 3500)'),
 ('m03 sin «se aprovecha»', 'public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)', array['p_contenido * p_rendimiento'], array['p_contenido'], 'pg_temp.a(''F01'', 1875.08, 6500)'),
 ('m04 cocina recibe algo', 'C', array['if not coalesce(public._fe_puede_local(p_local), false) then', 'v_rol := public._inv_vinculos_rol(p_local);'], array['if false then', 'v_rol := ''owner'';'], 'pg_temp.nada(''CK'')'),
 ('m05 salonero recibe algo', 'C', array['if not coalesce(public._fe_puede_local(p_local), false) then', 'v_rol := public._inv_vinculos_rol(p_local);'], array['if false then', 'v_rol := ''owner'';'], 'pg_temp.nada(''SA'')'),
 ('m06 manager de otro local', 'C', array['if not coalesce(public._fe_puede_local(p_local), false) then', 'v_rol := public._inv_vinculos_rol(p_local);'], array['if public._fe_rol_compras() is null then', 'v_rol := ''owner'';'], 'pg_temp.nada(''MB'')'),
 ('m07 varios productos sin pesar', 'C', array['when sum(comprado) > 0 then'], array['when false then'], 'pg_temp.a(''F03'', 1543.62, 5000)'),
 ('m08 sin dividir por el rinde', 'C', array['l.cantidad * un.mult / s.rinde_en_base end as tandas'], array['l.cantidad * un.mult end as tandas'], 'pg_temp.a(''F07'', 452.5, 3000)'),
 ('m09 el círculo no se dice', 'C', array['from exp e where e.corte is not null'], array['from exp e where false'], 'pg_temp.b(''G08'', ''ciclo'', ''C1'', 808.80)'),
 ('m10 más de 4 niveles no se dice', 'C', array['when e.nivel + 1 > 4 then ''muchos_niveles'''], array['when e.nivel + 1 > 9 then ''muchos_niveles'''], 'pg_temp.b(''G09'', ''muchos_niveles'', ''M5'')'),
 ('m11 preparación sin publicar como cero', 'C', array['when s.ver is null then ''sin_publicar'''], array['when s.ver is null then null'], 'pg_temp.b(''G04'', ''sin_publicar'', ''T'')'),
 ('m12 rinde faltante como cero', 'C', array['when s.rinde_en_base is null then ''preparacion_sin_rinde'''], array[''], 'pg_temp.b(''G11'', ''preparacion_sin_rinde'', ''SR'')'),
 ('m13 rinde en otra medida como cero', 'C', array['when s.rinde_base <> un.base then ''preparacion_otra_medida'''], array['when false then null'], 'pg_temp.b(''G05'', ''preparacion_otra_medida'', ''Q'')'),
 ('m14 un producto sin costo se ignora', 'C', array['when pc.referencia is null then ''producto_sin_costo'''], array['when false then null'], 'pg_temp.b(''G10'', ''producto_sin_costo'', ''P8'')'),
 ('m15 sin conversión como 1', 'public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)', array['when p_conversion is null then null'], array['when p_conversion is null then p_contenido * p_rendimiento'], 'pg_temp.b(''G03'', ''falta_conversion'', ''PL'')'),
 ('m16 ignora el retiro', 'public._recetario_vigente(uuid,text,date)', array['t.motivo = ''deshacer'''], array['false'], 'pg_temp.b(''G07'', ''sin_publicar'', ''G07'', null)'),
 ('m17 ignora las porciones del vínculo', 'C', array['b.porciones / q.porciones * k.parcial as costo'], array['1 / q.porciones * k.parcial as costo'], 'pg_temp.a(''F06M'', 500, 1500)'),
 ('m18 ignora que rinde 8 porciones', 'C', array['when f.rinde_unidad = ''porcion'' then f.rinde_cantidad'], array['when f.rinde_unidad = ''porcion'' then 1'], 'pg_temp.a(''F06'', 1000, 3000)'),
 ('m19 las cortesías bajan el precio', 'C', array['coalesce(sum(uds) filter (where cts <> 0), 0) as uds'], array['sum(uds) as uds'], 'pg_temp.a(''F01'', 1875.08, 6500)'),
 ('m20 un costo incompleto se muestra como total', 'C', array['''costo'', case when x.completo then round(x.costo, 2) end'], array['''costo'', round(x.costo, 2)'], 'pg_temp.b(''G01'', ''ingrediente_sin_producto'', ''I9'')'),
 ('m21 % y margen en un incompleto', 'C', array['''margen'', case when x.completo then'], array['''margen'', case when true then'], 'pg_temp.b(''G01'', ''ingrediente_sin_producto'', ''I9'')'),
 ('m22 una fecha pasada usa la versión de hoy', 'C', array['public._recetario_vigente(r.id, p_local, v_f)'], array['public._recetario_vigente(r.id, p_local, v_hoy)'], 'pg_temp.d03()'),
 ('m23 subió sin el mínimo de ₡50', 'C', array['and costo - costo_antes >= 50'], array[''], 'pg_temp.d01()'),
 ('m24 subió sin el mínimo de 5 %', 'C', array['costo >= costo_antes * 1.05'], array['true'], 'pg_temp.d01()'),
 ('m25 compara con un costo a mano que no se sabía', 'public._inv_costos_a_fecha(text,date,uuid[])', array['(p.costo_manual_en at time zone ''America/Costa_Rica'')::date <= p_fecha'], array['true'], 'pg_temp.d06()'),
 ('m26 el costo a una fecha cuenta compras de después', 'public._inv_costos_a_fecha(text,date,uuid[])', array['and x.fecha <= p_fecha'], array[''], 'pg_temp.igual_consumo()'),
 ('m27 inv_costos cambia su regla', 'public.inv_costos(text)', array['m.fecha > v_hoy - 90'], array['m.fecha > v_hoy - 30'], 'pg_temp.igual_costos(''p309a'')'),
 ('m28 suma compras a confirmar', 'public._inv_costos_a_fecha(text,date,uuid[])', array['and x.estado = ''vigente'''], array[''], 'pg_temp.a(''F08'', 2040, 6000)'),
 ('m29 se vende una preparación en gramos: la tanda entera', 'C', array['when f.rinde_unidad is null and f.tipo <> ''preparacion'' then 1 end'], array['else 1 end'], 'pg_temp.falta(pg_temp.f(pg_temp.costos(), ''VP''), ''sin_porciones'', ''P'')'),
 ('m30 cambió la medida y no se nota', 'public._inv_vinculo_cambio_medida(text,text,numeric,numeric,text,text,numeric)', array['p_contenido_ligado is distinct from p_contenido'], array['false'], 'pg_temp.b(''G15'', ''cambio_de_medida'', ''PC'')'),
 ('m31 la duda del jefe no se mira', 'C', array['d where d.cierre is null'], array['d where d.cierre is null and d.tipo <> ''duda_del_jefe'''], 'pg_temp.b(''H01'', ''duda_del_jefe'', ''H01'')'),
 ('m32 la duda dentro de una preparación no llega al plato', 'C', array['join quedo q on q.receta_id = e.receta_id where e.corte is null'], array['join quedo q on q.receta_id = e.receta_id where e.nivel = 0'], 'pg_temp.b(''H02'', ''duda_del_jefe'', ''HP'', 880)'),
 ('m33 una versión nueva borra la duda', 'D', array['(o.publicado_en, o.numero) <= (w.publicado_en, w.numero)'], array['o.id = w.id'], 'pg_temp.b(''H04'', ''duda_del_jefe'', ''H04'', 960)'),
 ('m34 «trae algo más» da por contestada la duda (la regla vieja)', 'D', array['where coalesce(e.x->>''texto'', '''') <> '''''], array['where coalesce(e.x->>''texto'', '''') <> '''' and not exists (select l.insumo_id from public.inv_receta_lineas l where l.version_id = w.id except select l.insumo_id from public.inv_receta_lineas l where l.version_id = o.id)'], 'pg_temp.b(''H15'', ''duda_del_jefe'', ''H15'', 200)'),
 ('m35 el cierre no se respeta', 'D', array['and c.clave = d.clave'], array['and false'], 'pg_temp.k01()'),
 ('m36 lo que la importación dejó afuera no se mira (combo)', 'D', array['where x->>''linea'' is not null and'], array['where false and'], 'pg_temp.b(''H08'', ''linea_sin_cargar'', ''H08'')'),
 ('m37 lo de la importación frena aunque el jefe la revisó', 'D', array['where not exists (select 1 from rev where'], array['where true or not exists (select 1 from rev where'], 'pg_temp.a(''H09'', 835, 1000)'),
 ('m38 cualquier nota de la importación cuenta como línea afuera (N3)', 'D', array['where x->>''linea'' is not null and'], array['where'], 'pg_temp.a(''H19'', 800, 1000)'),
 ('m44 un «así lo hacemos» da por vistas las líneas que no vio', 'D', array['x ? ''propuesta'' and x->>''resultado'' = ''publicada'''], array['x ? ''propuesta'''], 'pg_temp.b(''H07'', ''linea_sin_cargar'', ''H07'')'),
 ('m57 basta con que un jefe la haya revisado alguna vez', 'D', array['where not exists (select 1 from rev where rev.version = ('], array['where not exists (select 1 from rev join public.inv_receta_versiones z on z.id::text = rev.version where z.receta_id = w.receta_id or rev.version = ('], 'pg_temp.b(''H18'', ''linea_sin_cargar'', ''H18'', 835)'),
 ('m45 una sub-receta que entró vacía cuenta como línea afuera', 'D', array['x->>''tipo'' = ''subreceta_sin_ficha'' and'], array['false and'], 'pg_temp.a(''H20'', 800, 1000)'),
 ('m46 «Ya se agregó» sigue valiendo si esa versión se deshizo', 'D', array['(c.respuesta = ''no_lleva'' or'], array['(true or'], 'pg_temp.k09()'),
 ('m58 «Ya se agregó» de una versión deshecha vale para la siguiente (H1)', 'D', array['r.version_id = c.version_id and'], array['false and'], 'pg_temp.k15()'),
 ('m59 un retiro anulado sigue contando', 'D', array[' and r.anulado_en is null'], array[''], 'pg_temp.k16()'),
 ('m47 el manager cierra', 'K', array['not in (''owner'', ''contador'')'], array['not in (''owner'', ''contador'', ''manager'')'], 'pg_temp.k05()'),
 ('m48 el manager reabre', 'KR', array['not in (''owner'', ''contador'')'], array['not in (''owner'', ''contador'', ''manager'')'], 'pg_temp.k05()'),
 ('m49 el segundo pisa al primero', 'K', array['if d.cierre is not null then'], array['if false then'], 'pg_temp.k04()'),
 ('m50 la clave no distingue una revisión de otra', 'D', array['''jefe:'' || p.id || '':'' || e.n'], array['''jefe:'' || e.n'], 'pg_temp.k10()'),
 ('m51 lo que cerró un local vale para todos', 'D', array['c.location_id = p_local and'], array[''], 'pg_temp.k13()'),
 ('m52 el manager ve el texto de Drive', 'C', array['when v_rol = ''manager'' then'], array['when false then'], 'pg_temp.k14()'),
 ('m53 se cierra una duda que no existe', 'K', array['if not found then'], array['if false then'], 'pg_temp.k06()'),
 ('m54 cierra sin mirar rol, cuenta ni local', 'K', array['public._inv_vinculos_rol(p_local) not in'], array['public._recetario_rol() not in'], 'pg_temp.k05()'),
 ('m55 el texto de Drive no entra en la clave', 'D', array['|| md5(coalesce(f.texto, ''''))'], array['|| ''x'''], 'pg_temp.k12()'),
 ('m56 reabrir un cierre viejo reabre el nuevo', 'KR', array['where id = p_cierre and'], array['where clave = v_clave and'], 'pg_temp.k04()'),
 ('m39 nada se costea: ₡0 y margen 100 %', 'C', array['select f.id, ''nada_se_costea'', null, null from fic f where f.ver is not null and'], array['select f.id, ''nada_se_costea'', null, null from fic f where false and'], 'pg_temp.b(''H11'', ''nada_se_costea'', ''H11'', null)'),
 ('m40 «no se compra» deja de ser ₡0', 'C', array['where lin.receta_id = f.id and lin.base is not null)'], array['join ic on ic.insumo_id = lin.insumo_id and not ic.no_se_compra where lin.receta_id = f.id and lin.base is not null)'], 'pg_temp.agua()'),
 ('m41 un plato que rinde en unidades se divide en silencio', 'C', array['when f.rinde_unidad = ''porcion'' then'], array['when f.rinde_base = ''ud'' then'], 'pg_temp.b(''H13'', ''sin_porciones'', ''H13'', null)'),
 ('m42 el costo a mano de hoy, en un día en que no se sabía', 'public._inv_costos_a_fecha(text,date,uuid[])', array['(p.costo_manual_en at time zone ''America/Costa_Rica'')::date <= p_fecha'], array['true'], 'pg_temp.d10()'),
 ('m43 no se dice lo que bajó', 'C', array['-sum(su.sube * x.por_tanda) filter (where su.sube < 0) as bajo'], array['null::numeric as bajo'], 'pg_temp.d11()');
update _c309 set fn = 'public.inv_receta_costos(text,date,uuid)' where fn = 'C'; update _c309 set fn = 'public._recetario_dudas(text,uuid[])' where fn = 'D';
update _c309 set fn = 'public.inv_receta_duda_cerrar(text,uuid,text,text)' where fn = 'K'; update _c309 set fn = 'public.inv_receta_duda_reabrir(text,uuid)' where fn = 'KR';
do $mut$
declare m record; v_def text; v_ok boolean; i int; v_rompe text;
begin
  for m in select * from _c309 order by mut loop
    if not pg_temp.sin_rastro(m.chequeo) then insert into _m309 values (m.mut || ' (M0: el chequeo no da sin mutar)', false); continue; end if;
    begin
      v_def := pg_get_functiondef(m.fn::regprocedure); v_rompe := null;
      for i in 1 .. cardinality(m.de) loop
        if position(m.de[i] in v_def) = 0 then v_rompe := 'ancla ' || i; end if;
        v_def := replace(v_def, m.de[i], m.a[i]);
      end loop;
      if v_rompe is not null then raise exception '%', v_rompe; end if;
      execute v_def;
      execute 'select (' || m.chequeo || ')' into v_ok;
      raise exception '%', case when v_ok then 'MUT:pasa' else 'MUT:cae' end;
    exception when others then
      insert into _m309 values (m.mut || case when sqlerrm like 'MUT:%' then '' else ' (' || left(sqlerrm, 120) || ')' end, case sqlerrm when 'MUT:cae' then true when 'MUT:pasa' then false end);
    end;
  end loop;
end $mut$;

-- ── P2: volumen de prod (300 fichas, 700 códigos, 90 días de compras y 30 de ventas) en p309b ──
do $p2$
declare t0 timestamptz; v jsonb; t_l numeric; t_l2 numeric; t_d numeric; t_real numeric := 0; h date := pg_temp.h(); ow uuid := pg_temp.k('OW'); lo uuid := gen_random_uuid();
begin
  insert into public.inv_receta_insumos (id, nombre, unidad_base) select ('00000000-0000-4000-8310-' || lpad(n::text, 12, '0'))::uuid, 'P2 309 ingrediente ' || n, 'g' from generate_series(1, 260) n;
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, creado_por, creado_rol, unidad_base, contenido_base, contenido_origen)
  select ('00000000-0000-4000-8311-' || lpad(n::text, 12, '0'))::uuid, 'p309b', 'P2 309 producto ' || n, 'paquete', 'cocina', 'alimentos', 'alimentos', true, ow, 'owner', 'g', 1000, 'manual' from generate_series(1, 400) n;
  -- 6 000 compras en 120 días (prod: ~5 600 líneas)
  insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, moneda, tipo_cambio, fecha, proveedor, origen, origen_linea, idem_key, factor_usado, cantidad_original)
  select 'p309b', 'compra', ('00000000-0000-4000-8311-' || lpad((1 + n % 400)::text, 12, '0'))::uuid, 1 + n % 7, 1000 + (n * 37) % 9000, 'CRC', 1, h - (n % 120), 'prov-309', 'foto', 'p309b-' || n, 'p309b-' || n, 1, 1 + n % 7 from generate_series(1, 6000) n;
  insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (lo, 'p309b', 'venta', ow);
  -- cada ingrediente con 1 o 2 productos
  insert into public.inv_insumo_producto (location_id, insumo_id, destino, producto_id, rendimiento, insumo_base, producto_base, lote_id, creado_por)
  select 'p309b', ('00000000-0000-4000-8310-' || lpad(n::text, 12, '0'))::uuid, 'producto', ('00000000-0000-4000-8311-' || lpad(p::text, 12, '0'))::uuid, 0.9, 'g', 'g', lo, ow
    from generate_series(1, 260) n cross join lateral (select n as p union select 260 + n where n <= 140) x;
  -- 300 fichas: 60 preparaciones (20 llevan otra) y 240 platos de 6 líneas con 1 o 2 preparaciones
  insert into public.inv_recetas (id, nombre, area, tipo) select ('00000000-0000-4000-8312-' || lpad(n::text, 12, '0'))::uuid, 'P2 309 ficha ' || n, 'cocina', case when n <= 60 then 'preparacion' else 'plato' end from generate_series(1, 300) n;
  insert into public.inv_receta_versiones (id, receta_id, creado_por, rinde_cantidad, rinde_unidad) select ('00000000-0000-4000-8313-' || lpad(n::text, 12, '0'))::uuid, ('00000000-0000-4000-8312-' || lpad(n::text, 12, '0'))::uuid, ow,
         case when n <= 60 then 900 end, case when n <= 60 then 'g' end from generate_series(1, 300) n;
  insert into public.inv_receta_lineas (version_id, orden, insumo_id, subreceta_id, cantidad, unidad)
  select ('00000000-0000-4000-8313-' || lpad(n::text, 12, '0'))::uuid, g, case when sub is null then ('00000000-0000-4000-8310-' || lpad((1 + (n * 11 + g * 17) % 260)::text, 12, '0'))::uuid end,
         ('00000000-0000-4000-8312-' || lpad(sub::text, 12, '0'))::uuid, 20 + g, 'g'
    from generate_series(1, 300) n cross join generate_series(0, 5) g
    cross join lateral (select case when n > 60 and g = 5 then 1 + n % 60 when n > 60 and g = 4 and n % 2 = 0 then 1 + (n * 7) % 60 when n <= 20 and g = 5 then n + 20 when n between 21 and 40 and g = 5 then n + 20 end as sub) s;
  update public.inv_receta_versiones set estado = 'publicada', numero = 1, vigente_desde = now(), huella = 'x', publicado_por = ow, publicado_en = now() where id::text like '00000000-0000-4000-8313-%';
  -- todas publicadas por una revisión del jefe y todas con dudas al importarse: el caso que más cuesta mirar
  insert into public.inv_receta_import_corridas (hecho_por, formato, huella_lote) values (ow, 'p309', 'p309b');
  insert into public.inv_receta_importacion (receta_id, id_origen, referida, huella_fuente, estado, dudas, fuente, resultado, corrida_id)
  select r.id, 'p309b-' || r.id, false, 'x', 'por_completar', '[{"tipo": "insumo_fuera_glosario", "linea": 1, "detalle": "x"}]', '{"lineas": []}', 'creada', (select max(id) from public.inv_receta_import_corridas) from public.inv_recetas r where r.id::text like '00000000-0000-4000-8312-%';
  insert into public.inv_receta_propuestas (id, receta_id, location_id, area, contenido, accion, estado, perfil_id, version_publicada, resuelto_en)
  select gen_random_uuid(), v.receta_id, 'p309b', 'cocina', '{"lineas": [], "dudas": [{"texto": "No sé: «X»"}, {"texto": "No sé: «Y»"}]}', 'asi_lo_hacemos', 'publicada', ow, v.id, now() from public.inv_receta_versiones v where v.id::text like '00000000-0000-4000-8313-%';
  insert into public.inv_receta_duda_cierres (location_id, receta_id, clave, texto, respuesta, version_id, cerrada_por)
  select 'p309b', d.receta_id, d.clave, d.texto, case when d.clave like '%:1:%' then 'no_lleva' else 'ya_se_agrego' end, v.id, ow
    from public._recetario_dudas('p309b', array(select id from public.inv_receta_versiones where id::text like '00000000-0000-4000-8313-%')) d join public.inv_receta_versiones v on v.receta_id = d.receta_id;
  insert into public.pos_productos (local, codigo, nombre, familia, visto_desde, visto_hasta) select 'p309b', 'P2C' || n, 'P2 VENTA ' || n, 1, h - 60, h from generate_series(1, 700) n;
  insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, lote_id, creado_por) select 'p309b', 'P2C' || n, 'receta', ('00000000-0000-4000-8312-' || lpad((61 + n % 240)::text, 12, '0'))::uuid, lo, ow from generate_series(1, 700) n;
  -- 90 días de ventas: 15 000 facturas y 60 000 líneas (la lectura usa 30 días)
  insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, estado, canal, registrado_por, con_servicio, pax_alerta)
  select ('00000000-0000-4000-8314-' || lpad(n::text, 12, '0'))::uuid, 'p309b', 'F309B-' || n, ((h - 1 - n % 90) + time '19:00') at time zone 'America/Costa_Rica', 'C', 'salon', 'sistema', false, 'ok' from generate_series(1, 15000) n;
  insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, monto, familia)
  select ('00000000-0000-4000-8314-' || lpad(n::text, 12, '0'))::uuid, 'P2C' || (1 + (n * 13 + g * 101) % 700), 'P2 VENTA', 1, 4000 + g * 500, 1 from generate_series(1, 15000) n cross join generate_series(1, 4) g;
  perform set_config('request.jwt.claims', json_build_object('sub', ow, 'role', 'authenticated')::text, true);
  t0 := clock_timestamp(); v := public.inv_receta_costos('p309b'); t_l := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); v := public.inv_receta_costos('p309b'); t_l2 := round(extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp(); perform public.inv_receta_costos('p309b', null, '00000000-0000-4000-8312-000000000100'); t_d := round(extract(epoch from clock_timestamp() - t0) * 1000);
  if exists (select 1 from public.locations where id = 'santa-teresa') then t0 := clock_timestamp(); perform public.inv_receta_costos('santa-teresa'); t_real := round(extract(epoch from clock_timestamp() - t0) * 1000); end if;
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.r('P2 menos de 2 000 ms la lista y el detalle, con las 700 filas completas', greatest(t_l, t_l2, t_d, t_real) < 2000 and (select count(*) from jsonb_array_elements(v->'filas') x where x->>'estado' = 'completo') >= 700);
  perform pg_temp.r('D12 en cada plato que subió, los renglones suman la diferencia', count(*) > 20 and count(*) filter (where (x->>'otras_subas')::numeric > 0 and (x->>'bajo')::numeric > 0) > 0
    and bool_and(abs((select sum((z->>'colones')::numeric) from jsonb_array_elements(x->'subas') z) + (x->>'otras_subas')::numeric - (x->>'bajo')::numeric - (x->>'costo')::numeric + (x->>'costo_antes')::numeric) < 0.05), count(*)::text) from jsonb_array_elements(v->'filas') x where x->>'subio' = 'true';
  perform set_config('t309.p2', format('lista %s y %s ms · detalle %s ms · santa-teresa %s ms · %s filas · %s KB', t_l, t_l2, t_d, t_real, jsonb_array_length(v->'filas'), round(length(v::text) / 1024.0)), true);
end $p2$;
-- @@309R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: las funciones fuera; la tabla queda como rastro porque hay dudas cerradas; lo de antes sigue', to_regclass('public.inv_receta_duda_cierres') is not null and to_regprocedure('public._recetario_dudas(text,uuid[])') is null and to_regprocedure('public.inv_receta_duda_cerrar(text,uuid,text,text)') is null and to_regprocedure('public.inv_receta_duda_reabrir(text,uuid)') is null and to_regprocedure('public.inv_receta_costos(text,date,uuid)') is null and to_regprocedure('public._inv_costos_a_fecha(text,date,uuid[])') is null
  and to_regprocedure('public.inv_recetas_salud(text,integer)') is not null and to_regprocedure('public.inv_costos(text)') is not null);
do $fin$
declare v_ok int; v_n int; v_mal text; v_mut int; v_mm text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), ' | ') filter (where not ok) into v_ok, v_n, v_mal from _r309;
  select count(*) filter (where cae), string_agg(mut, ' | ') filter (where cae is not true) into v_mut, v_mm from _m309;
  if v_ok < v_n or v_n <> 103 or v_mut <> 59 then
    raise exception '309-FALLAN: % de % (esperados 103) · % · mutaciones que muerden % de 59 · % · P2 %', v_ok, v_n, v_mal, v_mut, v_mm, current_setting('t309.p2', true);
  end if;
  raise exception '309-OK: % de % · % mutaciones muerden · P2 % · rollback ok', v_ok, v_n, v_mut, current_setting('t309.p2', true);
end $fin$;
