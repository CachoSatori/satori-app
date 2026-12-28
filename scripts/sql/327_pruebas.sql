-- 327_pruebas · Personal, PR 1 (ficha). UNA transacción descartada sobre una base con la 324: aplica la 327, corre los casos y las mutaciones,
-- aplica la vuelta atrás y termina en un error que descarta todo. Nunca prod. Se arma con scripts/sql/327_pruebas.py.
-- Resultado: «327-OK …» o «327-FALLAN …». Todo ficticio. Cada pedido va con el JWT de una cuenta del rol y «set role authenticated» (regla 4).
begin;
create temp table _antes327 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@327@@
create temp table _r327 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r327 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k327 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language plpgsql as $f$
declare v uuid; begin
  select id into v from _k327 where k = p_k;
  if v is null then insert into _k327 (k) values (p_k) returning id into v; end if; return v; end $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>:<mensaje>", "detalle": …}
create function pg_temp.como(p_q text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; v_det text; v_hint text; v_uid uuid := case when p_q is not null then pg_temp.k(p_q) end; begin
  if v_uid is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  get stacked diagnostics v_det = pg_exception_detail, v_hint = pg_exception_hint;
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm, 'detalle', nullif(v_det, ''), 'pista', nullif(v_hint, ''));
end $f$;
create function pg_temp.err(p jsonb) returns text language sql as $f$ select left(p->>'error', 5) $f$;
-- la respuesta sin sus ids: un uuid al azar puede traer cualquier número
create function pg_temp.sin_ids(p jsonb) returns text language sql as $f$ select regexp_replace(p::text, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '', 'g') $f$;
create function pg_temp.hoy() returns date language sql as $f$ select public._per_hoy() $f$;

insert into public.locations (id, name) values ('p327a', 'Local Ficticio A'), ('p327b', 'Local Ficticio B');
select pg_temp.k(x) from unnest(array['OW', 'CO', 'MA', 'MB', 'SA', 'CA', 'KA', 'SN', 'IN']) x;
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 327 ' || k)::jsonb from _k327;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('SA', 'salonero', true), ('CA', 'cajero', true),
               ('KA', 'cocina', true), ('SN', 'manager', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k327);
insert into public.profile_locations (profile_id, location_id, principal) values (pg_temp.k('MA'), 'p327a', true), (pg_temp.k('SA'), 'p327a', true), (pg_temp.k('CA'), 'p327a', true),
  (pg_temp.k('KA'), 'p327a', true), (pg_temp.k('MB'), 'p327b', true), (pg_temp.k('IN'), 'p327a', true);   -- SN: manager sin local
insert into public.employees (id, full_name, role, is_active, location_id, profile_id) values
  (pg_temp.k('e_ana'), 'ANA', 'salonero', true, 'p327a', pg_temp.k('SA')), (pg_temp.k('e_ana2'), 'ANA CAJA', 'cajero', true, 'p327a', null),
  (pg_temp.k('e_conta'), 'CONTA', 'manager', true, 'p327a', pg_temp.k('CO')), (pg_temp.k('e_baja'), 'VIEJO', 'runner', false, 'p327a', null), (pg_temp.k('e_b'), 'BETO B', 'salonero', true, 'p327b', null);
insert into public.hor_puestos (id, location_id, area, nombre) values (pg_temp.k('h_salon'), 'p327a', 'salon', 'Salón'), (pg_temp.k('h_barra'), 'p327a', 'barra', 'Barra'), (pg_temp.k('h_b'), 'p327b', 'salon', 'Salón');

-- atajos
create function pg_temp.alta(p_q text, p_f text, p_nombre text, p_ing date, p_mas text default '', p_loc text default 'p327a') returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_alta(%L, %L, %L, %L, %L%s)', p_loc, pg_temp.k(p_f), p_nombre, 'cocina', p_ing, p_mas)) $f$;
create function pg_temp.ver(p_q text, p_f text, p_loc text default 'p327a') returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_ficha(%L, %L)', pg_temp.k(p_f), p_loc)) $f$;
create function pg_temp.lista(p_q text, p_loc text default 'p327a') returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_lista(%L)', p_loc)) $f$;
create function pg_temp.en_lista(p jsonb, p_nombre text) returns jsonb language sql as $f$ select x from jsonb_array_elements(p->'personas') x where x->>'nombre' = p_nombre $f$;
create function pg_temp.ver_n(p_f text) returns int language sql as $f$ select version from public.per_fichas where id = pg_temp.k(p_f) $f$;
create function pg_temp.datos(p_q text, p_f text, p_d jsonb, p_otra boolean default false, p_v int default null, p_loc text default 'p327a') returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_datos_guardar(%L, %L, %s, %L::jsonb, %L)', pg_temp.k(p_f), p_loc, coalesce(p_v, pg_temp.ver_n(p_f)), p_d, p_otra)) $f$;
create function pg_temp.tarifa(p_q text, p_f text, p_hora numeric, p_fijo numeric, p_desde date default null, p_puesto text default null, p_v int default null) returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_tarifa_guardar(%L, %L, %s, %L, %L, %L, %L)', pg_temp.k(p_f), 'p327a', coalesce(p_v, pg_temp.ver_n(p_f), 0), p_hora, p_fijo, p_desde, case when p_puesto is not null then pg_temp.k(p_puesto) end)) $f$;
create function pg_temp.rige(p_f text, p_dia date, p_puesto text default null) returns numeric language sql as $f$
  select por_hora_crc from public._per_tarifa_en(pg_temp.k(p_f), 'p327a', p_dia, case when p_puesto is not null then pg_temp.k(p_puesto) end) $f$;
create function pg_temp.banco(p_q text, p_f text, p_cuenta text) returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_banco_guardar(%L, %L, %L, %L, %L)', pg_temp.k(p_f), 'p327a', 'Banco Ficticio', p_cuenta, 'Titular Ficticio')) $f$;
create function pg_temp.cuenta(p_f text, p_estado text) returns uuid language sql as $f$ select id from public.per_banco where ficha_id = pg_temp.k(p_f) and estado = p_estado $f$;
create function pg_temp.conf(p_q text, p_f text, p_vale boolean default true, p_id uuid default null) returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_banco_confirmar(%L, %L, %L, %L)', pg_temp.k(p_f), 'p327a', coalesce(p_id, pg_temp.cuenta(p_f, 'por_confirmar')), p_vale)) $f$;
create function pg_temp.contrato(p_q text, p_f text, p_ing date, p_rel text, p_motivo text default null, p_v int default null) returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_contrato_guardar(%L, %L, %s, %L, %L, %L)', pg_temp.k(p_f), 'p327a', coalesce(p_v, pg_temp.ver_n(p_f)), p_ing, p_rel, p_motivo)) $f$;
create function pg_temp.dar(p_q text, p_f text, p_sal date, p_motivo text) returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_baja(%L, %L, %L, %L)', pg_temp.k(p_f), 'p327a', p_sal, p_motivo)) $f$;
create function pg_temp.pedir(p_q text, p_f text, p_sal date, p_motivo text, p_loc text default 'p327a') returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_baja_pedir(%L, %L, %L, %L)', pg_temp.k(p_f), p_loc, p_sal, p_motivo)) $f$;
create function pg_temp.pedida(p_f text) returns uuid language sql as $f$ select id from public.per_bajas_pedidas where ficha_id = pg_temp.k(p_f) and estado in ('pedida', 'programada') $f$;
create function pg_temp.resolver(p_q text, p_f text, p_que text, p_resp text default null, p_id uuid default null, p_loc text default 'p327a') returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_baja_resolver(%L, %L, %L, %L, %L)', pg_temp.k(p_f), p_loc, coalesce(p_id, pg_temp.pedida(p_f)), p_que, p_resp)) $f$;
create function pg_temp.corregir(p_q text, p_f text, p_sal date, p_motivo text, p_id uuid default null) returns jsonb language sql as $f$
  select pg_temp.como(p_q, format('public.per_baja_corregir(%L, %L, %L, %L, %L)', pg_temp.k(p_f), 'p327a', coalesce(p_id, pg_temp.pedida(p_f)), p_sal, p_motivo)) $f$;
-- dar la baja y, si el último día es hoy, cerrarla ya
create function pg_temp.baja(p_q text, p_f text, p_sal date, p_motivo text) returns jsonb language plpgsql as $f$ declare v jsonb; begin
  v := pg_temp.dar(p_q, p_f, p_sal, p_motivo); if v->'baja'->>'estado' = 'programada' and p_sal = pg_temp.hoy() then v := pg_temp.resolver(p_q, p_f, 'cerrar'); end if; return v; end $f$;
-- el reloj de la base, para probar el borde del día en Costa Rica: solo cambia «ahora», no la cuenta de la fecha
do $rel$ begin execute replace(pg_get_functiondef('public._per_hoy()'::regprocedure), 'now()', $x$coalesce(nullif(current_setting('p327.ahora', true), '')::timestamptz, now())$x$); end $rel$;
create function pg_temp.reloj(p_dia date, p_hora time) returns text language sql as $f$ select set_config('p327.ahora', case when p_dia is null then '' else ((p_dia + p_hora) at time zone 'America/Costa_Rica')::text end, true) $f$;
create function pg_temp.activa(p_f text) returns boolean language sql as $f$ select e.is_active from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = pg_temp.k(p_f) and x.principal $f$;
create function pg_temp.volver(p_q text, p_f text, p_ing date) returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_volver(%L, %L, %L)', pg_temp.k(p_f), 'p327a', p_ing)) $f$;
create function pg_temp.unir(p_q text, p_f text, p_e text) returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_unir(%L, %L, %L)', pg_temp.k(p_f), 'p327a', pg_temp.k(p_e))) $f$;

-- ── A · alta ──
create temp table _a on commit drop as select pg_temp.alta('MA', 'luz', 'luz', pg_temp.hoy() - 30, ', null, ''8000-0001''') v;
select pg_temp.r('A01 el encargado crea en su local: persona activa en Empleados, ficha y contrato vigente, sin tarifa', v->>'nombre' = 'LUZ' and v->>'rol' = 'cocina' and v->>'acceso' = 'encargado' and v->'tarifas' = '[]' and jsonb_array_length(v->'contratos') = 1
  and (select count(*) = 1 from public.employees where full_name = 'LUZ' and location_id = 'p327a' and is_active), left(v::text, 400)) from _a;
select pg_temp.r('A02 el mismo pedido reenviado no crea otra persona', pg_temp.alta('MA', 'luz', 'luz', pg_temp.hoy() - 30, ', null, ''8000-0001''')->>'nombre' = 'LUZ' and (select count(*) = 1 from public.employees where full_name = 'LUZ'));
select pg_temp.r('A03 salonero, cajero, cocina, sin local, inactivo, otro local y anon no crean', bool_and(pg_temp.err(pg_temp.alta(q, 'x' || coalesce(q, ''), 'nadie', pg_temp.hoy())) = '42501') and not exists (select 1 from public.employees where full_name = 'NADIE'))
  from unnest(array['SA', 'CA', 'KA', 'SN', 'IN', 'MB', null]) q;
select pg_temp.r('A04 el encargado no manda documento ni tarifa', pg_temp.err(pg_temp.alta('MA', 'xx', 'nadie', pg_temp.hoy(), ', null, null, ''D-1234''')) = '42501' and pg_temp.err(pg_temp.alta('MA', 'xx', 'nadie', pg_temp.hoy(), ', null, null, null, 1000')) = '42501');
select pg_temp.alta('OW', 'mar', 'mar', pg_temp.hoy() - 60, ', null, ''+506 8000 0002'', ''1-0000-0001'', 1000');
select pg_temp.r('A05 el dueño, con documento y tarifa: la primera rige desde el ingreso, no desde hoy', pg_temp.rige('mar', pg_temp.hoy() - 60) = 1000 and (select desde = pg_temp.hoy() - 60 from public.per_tarifas where ficha_id = pg_temp.k('mar')));
create temp table _a6 on commit drop as select pg_temp.alta('OW', 'dup', 'otra', pg_temp.hoy(), ', null, null, ''100000001''') v;
select pg_temp.r('A06 el mismo documento escrito distinto: no crea, y dice de quién es', v->'misma' @> '{"por": "documento", "nombre": "MAR", "activa": true}' and not exists (select 1 from public.employees where full_name = 'OTRA'), v::text) from _a6;
select pg_temp.r('A07 con el documento repetido no se puede insistir', pg_temp.alta('OW', 'dup', 'otra', pg_temp.hoy(), ', null, null, ''100000001'', null, null, true') ? 'misma');
select pg_temp.r('A08 el mismo teléfono avisa; diciendo que es otra persona, sigue', pg_temp.alta('MA', 'sol', 'sol', pg_temp.hoy(), ', null, ''80000001''')->'misma' @> '{"por": "telefono", "nombre": "LUZ"}'
  and pg_temp.alta('MA', 'sol', 'sol', pg_temp.hoy(), ', null, ''80000001'', null, null, null, true')->>'nombre' = 'SOL');
select pg_temp.r('A09 el encargado de otro local recibe el aviso SIN nombre ni ficha', (v->'misma') = '{"por": "telefono", "ficha": null, "nombre": null, "activa": null}', v::text) from (select pg_temp.alta('MB', 'zz', 'zoe', pg_temp.hoy(), ', null, ''80000001''', 'p327b') v) q;
select pg_temp.alta('OW', 'ana', null, pg_temp.hoy() - 100, format(', %L', pg_temp.k('e_ana')));
select pg_temp.r('A10 abrir la ficha de quien ya está en Empleados no crea otra fila; dos veces, no', (select count(*) = 1 from public.employees where full_name = 'ANA') and pg_temp.alta('OW', 'ana_b', null, pg_temp.hoy(), format(', %L', pg_temp.k('e_ana')))->>'detalle' = 'ya_tiene');
select pg_temp.r('A11 alguien inactivo o de otro local no abre ficha acá', pg_temp.err(pg_temp.alta('OW', 'x1', null, pg_temp.hoy(), format(', %L', pg_temp.k('e_baja')))) = '22023' and pg_temp.err(pg_temp.alta('OW', 'x1', null, pg_temp.hoy(), format(', %L', pg_temp.k('e_b')))) = '22023');

-- ── P · permisos de lectura ──
select pg_temp.contrato('OW', 'mar', pg_temp.hoy() - 60, 'planilla');
select pg_temp.datos('CO', 'mar', '{"nombre_completo": "Mar Ficticia Prueba", "nacimiento": "1995-05-05", "emergencia_nombre": "Contacto", "emergencia_telefono": "80000003"}');
select pg_temp.banco('CO', 'mar', 'CR00 0000 0000 0000 0000 01');
select pg_temp.r('P01 salonero, cajero, cocina, otro local, sin local, inactivo y anon: ficha y lista, 42501', bool_and(pg_temp.err(pg_temp.ver(q, 'mar')) = '42501' and pg_temp.err(pg_temp.lista(q)) = '42501')) from unnest(array['SA', 'CA', 'KA', 'MB', 'SN', 'IN', null]) q;
select pg_temp.r('P02 el salonero no lee ni SU ficha por acá (eso es otro PR)', pg_temp.err(pg_temp.ver('SA', 'ana')) = '42501');
select pg_temp.r('P03 el encargado ve teléfono, emergencia y tarifa', v @> '{"telefono": "+506 8000 0002", "emergencia_nombre": "Contacto"}' and v->'tarifas'->0->>'por_hora' = '1000.00', left(v::text, 600)) from (select pg_temp.ver('MA', 'mar') v) q;
select pg_temp.r('P04 el encargado NO recibe banco, documento, nombre completo, nacimiento, relación, avisos, motivos ni el rastro', not (v ?| array['banco', 'documento', 'documento_vence', 'nombre_completo', 'nacimiento', 'cambios', 'sumables', 'consentimiento_en'])
  and pg_temp.sin_ids(v) !~ 'CR0000|Banco Fict|Titular|Prueba|0000-0001|1995|planilla|aviso_' and not v->'faltan' ?| array['banco', 'banco_confirmar', 'documento', 'documento_visto', 'relacion'], left(v::text, 900)) from (select pg_temp.ver('MA', 'mar') v) q;
select pg_temp.r('P05 owner y contador ven todo', bool_and(v->'banco'->0->>'cuenta' = 'CR00000000000000000001' and v->>'documento' = '1-0000-0001' and v->'contratos'->0->>'relacion' = 'planilla' and jsonb_array_length(v->'cambios') > 0)) from unnest(array['OW', 'CO']) q, lateral (select pg_temp.ver(q, 'mar') v) x;
select pg_temp.r('P11 en la lista, al encargado no le dice nada de lo del dueño', pg_temp.en_lista(pg_temp.lista('MA'), 'MAR')->'faltan' = '[]' and pg_temp.en_lista(pg_temp.lista('OW'), 'MAR')->'faltan' ? 'banco_confirmar');
select pg_temp.r('P06 la lista no trae nada sensible', pg_temp.sin_ids(pg_temp.lista(q)) !~ 'CR0000|8000|Prueba|1000' and pg_temp.sin_ids(pg_temp.lista(q)) ~ 'MAR') from unnest(array['OW', 'MA']) q;
select pg_temp.r('P07 las tablas, directo: ninguna para nadie; todas con RLS y sin políticas', (select bool_and(not has_table_privilege(r, 'public.' || t, p)) from unnest(array['anon', 'authenticated']) r,
    unnest(array['per_fichas', 'per_ficha_empleados', 'per_contratos', 'per_tarifas', 'per_banco', 'per_bajas_pedidas', 'salarios_minimos', 'per_cambios']) t, unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p)
  and (select count(*) = 8 and bool_and(relrowsecurity) from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and (relname like 'per\_%' or relname = 'salarios_minimos'))
  and not exists (select 1 from pg_policies where tablename like 'per\_%' or tablename = 'salarios_minimos')
  and (select bool_and(pg_temp.err(pg_temp.como(q, '(select count(*) from public.' || t || ')')) = '42501') from unnest(array['SA', 'MA', 'OW', null]) q, unnest(array['per_banco', 'per_tarifas', 'per_fichas']) t));
select pg_temp.r('P08 anon no ejecuta ninguna; authenticated, ninguna interna; secuencias cerradas', (select count(*) = 17 and bool_and(not has_function_privilege('anon', oid, 'execute') and has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'per\_%')
  and (select bool_and(not has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace and proname like '\_per\_%')
  and (select count(*) = 3 and bool_and(not has_sequence_privilege(r, oid, 'usage') and not has_sequence_privilege(r, oid, 'select')) from pg_class, (values ('anon')) x(r) where relkind = 'S' and (relname like 'per\_%' or relname like 'salarios_minimos%')));
select pg_temp.r('P09 toda función con security definer y search_path fijo', bool_and(prosecdef or proname in ('_per_hoy', '_per_solo_inserta', '_per_revisar')) and bool_and(array_to_string(proconfig, ',') like '%search_path=public, pg_temp%')) from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'per\_%' or proname like '\_per\_%');
select pg_temp.r('P10 employees no ganó ninguna columna', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'employees' and column_name ~ 'cuenta_crc|documento|telefono|nacimiento|ficha'));

-- ── E · permisos de escritura ──
create function pg_temp.escribe(p_q text) returns text language sql as $f$ select string_agg(distinct coalesce(pg_temp.err(pg_temp.como(p_q, x)), 'entró'), ',') from unnest(array[
  format('public.per_contrato_guardar(%L, %L, 1, %L, %L)', pg_temp.k('mar'), 'p327a', pg_temp.hoy(), 'socio'), format('public.per_tarifa_guardar(%L, %L, 1, 5, null, %L)', pg_temp.k('mar'), 'p327a', pg_temp.hoy()),
  format('public.per_banco_guardar(%L, %L, %L, %L, %L)', pg_temp.k('mar'), 'p327a', 'Otro', '12345', 'Otro Titular'), format('public.per_banco_confirmar(%L, %L, %L, true)', pg_temp.k('mar'), 'p327a', pg_temp.cuenta('mar', 'por_confirmar')),
  format('public.per_confirmar(%L, %L, %L, %L)', pg_temp.k('mar'), 'p327a', 'seguro', pg_temp.hoy()), format('public.per_baja(%L, %L, %L, %L)', pg_temp.k('mar'), 'p327a', pg_temp.hoy(), 'motivo'),
  format('public.per_unir(%L, %L, %L)', pg_temp.k('mar'), 'p327a', pg_temp.k('e_ana2')), $$public.per_minimos('p327a')$$, format('public.per_minimo_guardar(%L, %L, %L, 1, %L)', 'p327a', 'cocina', 'Decreto', pg_temp.hoy())]) x $f$;
select pg_temp.r('E01 contrato, tarifa, banco, casillas, baja, unir y mínimos: solo owner y contador (' || coalesce(q, 'anon') || ')', pg_temp.escribe(q) = '42501', pg_temp.escribe(q)) from unnest(array['MA', 'SA', 'CA', 'KA', 'MB', 'SN', 'IN', null]) q;
select pg_temp.r('E02 datos: los demás roles y otros locales, no', bool_and(pg_temp.err(pg_temp.datos(q, 'mar', '{"telefono": "80000009"}')) = '42501')) from unnest(array['SA', 'CA', 'KA', 'MB', 'SN', 'IN', null]) q;
select pg_temp.r('E03 el encargado cambia el teléfono; nombre, documento o nacimiento, no', pg_temp.datos('MA', 'luz', '{"telefono": "80000004"}')->>'telefono' = '80000004'
  and (select bool_and(pg_temp.err(pg_temp.datos('MA', 'luz', jsonb_build_object(x, '2000-01-01'))) = '42501') from unnest(array['nombre_completo', 'documento', 'documento_vence', 'nacimiento']) x));
select pg_temp.r('E04 un dato que la ficha no pide (dirección, estado civil, salud) no entra', pg_temp.err(pg_temp.datos('OW', 'luz', '{"direccion": "x"}')) = '22023');
select pg_temp.r('E05 con la versión vieja no pisa', pg_temp.datos('OW', 'luz', '{"telefono": "80000005"}', false, 1)->>'detalle' = 'cambio');
select pg_temp.r('E06 la ficha de otro local no se abre pasando el local propio', pg_temp.err(pg_temp.ver('MB', 'mar', 'p327b')) = '42501' and pg_temp.err(pg_temp.datos('MB', 'mar', '{"telefono": "80000009"}', false, null, 'p327b')) = '42501');
select pg_temp.r('E07 el documento de otra ficha no se puede poner en esta', pg_temp.datos('OW', 'luz', '{"documento": "1 0000 0001"}')->'misma'->>'por' = 'documento' and pg_temp.datos('OW', 'luz', '{"documento": "1 0000 0001"}', true) ? 'misma');
select pg_temp.r('E08 el rastro dice qué cambió y nunca el valor', (select count(*) > 0 and bool_and(detalle::text !~ '8000|CR0|Ficticia|0001|1995') from public.per_cambios where accion in ('datos', 'banco')));
create function pg_temp.dir(p_sql text) returns text language plpgsql as $f$ begin execute p_sql; return 'entró'; exception when others then return sqlstate; end $f$;
select pg_temp.r('E09 tarifas, mínimos y rastro solo insertan, ni siquiera el dueño de la base', pg_temp.dir('update public.per_tarifas set por_hora_crc = 1') = '42501' and pg_temp.dir('delete from public.per_tarifas') = '42501' and pg_temp.dir('delete from public.per_cambios') = '42501');
select pg_temp.r('E10 con ficha, la persona no se borra de Empleados', pg_temp.dir(format('delete from public.employees where id = %L', pg_temp.k('e_ana'))) = '23503');

-- ── F · ningún error lleva datos de la ficha (ni en el mensaje, ni en el detalle, ni en la pista) ──
create temp table _f on commit drop as select q, x, pg_temp.como(q, x) as v from unnest(array['MA', 'OW']) q, unnest(array[
  format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), '{"emergencia_nombre": "x"}'), format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), '{"telefono": "1"}'),
  format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), '{"telefono": "sin numeros"}'), format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), jsonb_build_object('emergencia_telefono', repeat('8', 30))),
  format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), '{"documento": "--"}'), format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), '{"nombre_completo": "x"}'),
  format('public.per_datos_guardar(%L, %L, %s, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), '{"nacimiento": "hola"}'), format('public.per_alta(%L, %L, %L, %L, %L, null, %L)', 'p327a', pg_temp.k('fz'), 'zeta', 'cocina', pg_temp.hoy(), '123'),
  format('public.per_alta(%L, %L, %L, %L, %L, null, null, %L)', 'p327a', pg_temp.k('fz'), 'zeta', 'cocina', pg_temp.hoy(), '-'), format('public.per_alta(%L, %L, %L, %L, %L, null, null, null, 0.001)', 'p327a', pg_temp.k('fz'), 'zeta', 'cocina', pg_temp.hoy()),
  format('public.per_tarifa_guardar(%L, %L, %s, %L, null, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), 'NaN', pg_temp.hoy()), format('public.per_tarifa_guardar(%L, %L, %s, null, 1e15, %L)', pg_temp.k('mar'), 'p327a', pg_temp.ver_n('mar'), pg_temp.hoy()),
  format('public.per_banco_guardar(%L, %L, %L, %L, %L)', pg_temp.k('mar'), 'p327a', 'B', '1', 'x'), format('public.per_baja(%L, %L, %L, %L)', pg_temp.k('mar'), 'p327a', pg_temp.hoy(), 'x'),
  format('public.per_minimo_guardar(%L, %L, %L, %L, %L)', 'p327a', 'cocina', 'Decreto', 'NaN', pg_temp.hoy())]) x;
select pg_temp.r('F01 datos mal escritos: 22023 o 42501 (o la conversión de lo propio), y sin detalle ni pista', bool_and(pg_temp.err(v) in ('22023', '42501', '22007') or v->>'detalle' = 'falta_motivo') and bool_and(v->>'detalle' is null or v->>'detalle' = 'falta_motivo') and bool_and(coalesce(v->>'pista', '') = '') and count(*) = 30,
  string_agg(v::text, ' | ') filter (where pg_temp.err(v) not in ('22023', '42501', '22007'))) from _f;
select pg_temp.r('F02 ningún error nombra a la persona, su documento, su nacimiento ni su cuenta', bool_and(v::text !~ 'Mar Fict|0000-0001|1995|CR0000|0002')) from _f;
select pg_temp.r('F03 el mensaje dice qué está mal, sin nombrar la tabla', bool_and(v->>'error' !~* 'constraint|relation|per_fichas|violates') and count(*) filter (where v->>'error' ~ 'contacto de emergencia') >= 4 and count(*) filter (where v->>'error' ~ 'revisá el teléfono: le faltan números') >= 4) from _f;
select pg_temp.r('F04 quien reusa el id de una ficha ajena no se entera de nada', v->>'error' = '22023:cerrá y volvé a empezar el alta' and v->>'detalle' is null, v::text) from (select pg_temp.alta('MA', 'mar', 'robo', pg_temp.hoy()) v) q;
select pg_temp.r('F05 toda función que escribe tapa el detalle de lo que frene la tabla', count(*) = 14 and bool_and(prosrc ~ 'exception when integrity_constraint_violation then raise exception ''no se pudo guardar'), string_agg(proname, ',') filter (where prosrc !~ 'exception when integrity_constraint_violation'))
  from pg_proc where pronamespace = 'public'::regnamespace and proname like 'per\_%' and provolatile = 'v';
-- la red sola: sin la revisión previa, lo que frena la tabla sale igual sin la fila
create function pg_temp.solo_red() returns jsonb language plpgsql as $f$ declare v jsonb; begin
  execute $g$create or replace function public._per_revisar(f public.per_fichas) returns void language sql stable set search_path = public, pg_temp as 'select null::void'$g$;
  v := pg_temp.datos('MA', 'mar', '{"emergencia_nombre": "x"}'); raise exception '%', v; exception when others then return sqlerrm::jsonb; end $f$;
select pg_temp.r('F06 si algo se le escapa a la revisión, la red responde sin detalle', pg_temp.solo_red() @> '{"error": "22023:no se pudo guardar: hay un dato repetido o mal escrito", "detalle": null, "pista": null}', pg_temp.solo_red()::text);

-- ── T · tarifa con fecha ──
select pg_temp.tarifa('OW', 'mar', 1500, null, pg_temp.hoy() + 5);
select pg_temp.r('T01 una tarifa futura no cambia ayer ni hoy; ese día, sí', pg_temp.rige('mar', pg_temp.hoy() - 1) = 1000 and pg_temp.rige('mar', pg_temp.hoy()) = 1000 and pg_temp.rige('mar', pg_temp.hoy() + 5) = 1500);
select pg_temp.r('T02 cero, negativa, vacía o de antes del ingreso: no', bool_and(pg_temp.err(x) = '22023')) from unnest(array[pg_temp.tarifa('OW', 'mar', 0, null, pg_temp.hoy()), pg_temp.tarifa('OW', 'mar', -5, null, pg_temp.hoy()),
  pg_temp.tarifa('OW', 'mar', null, null, pg_temp.hoy()), pg_temp.tarifa('OW', 'mar', 1200, 0, pg_temp.hoy()), pg_temp.tarifa('OW', 'mar', 1200, null, pg_temp.hoy() - 61), pg_temp.tarifa('OW', 'mar', 1200, null, null)]) x;
select pg_temp.r('T08 NaN, casi cero o un disparate: no', bool_and(x->>'error' = '22023:revisá el monto: tiene que ser mayor que cero')) from unnest(array[pg_temp.tarifa('OW', 'mar', 'NaN', null, pg_temp.hoy()), pg_temp.tarifa('OW', 'mar', 0.001, null, pg_temp.hoy()), pg_temp.tarifa('OW', 'mar', 1000, 'NaN', pg_temp.hoy()), pg_temp.tarifa('OW', 'mar', 1e12, null, pg_temp.hoy())]) x;
select pg_temp.r('T09 dos cambian la tarifa a la vez: el segundo, con la versión vieja, no entra', pg_temp.tarifa('CO', 'mar', 1400, null, pg_temp.hoy(), null, pg_temp.ver_n('mar') - 1)->>'detalle' = 'cambio');
select pg_temp.tarifa('OW', 'mar', 1550, null, pg_temp.hoy() + 5);
select pg_temp.r('T03 corregir el mismo día: vale la última, y queda la anterior', pg_temp.rige('mar', pg_temp.hoy() + 5) = 1550 and (select count(*) = 3 from public.per_tarifas where ficha_id = pg_temp.k('mar')));
select pg_temp.tarifa('OW', 'mar', 1800, null, pg_temp.hoy() - 10, 'h_barra');
select pg_temp.r('T04 la del puesto gana en su puesto; en los demás y antes de su fecha, la general', pg_temp.rige('mar', pg_temp.hoy(), 'h_barra') = 1800 and pg_temp.rige('mar', pg_temp.hoy(), 'h_salon') = 1000 and pg_temp.rige('mar', pg_temp.hoy() - 11, 'h_barra') = 1000);
select pg_temp.r('T10 la primera no puede ser de un solo puesto: los demás quedarían sin tarifa', pg_temp.tarifa('OW', 'luz', 1800, null, pg_temp.hoy(), 'h_barra')->>'error' ~ 'primero cargá la tarifa que vale para todos');
select pg_temp.r('T05 un puesto de otro local, no', pg_temp.err(pg_temp.tarifa('OW', 'mar', 1800, null, pg_temp.hoy(), 'h_b')) = '22023');
select pg_temp.r('T06 sin tarifa o fuera del contrato no devuelve nada (vacío, no cero)', pg_temp.rige('luz', pg_temp.hoy()) is null and pg_temp.rige('mar', pg_temp.hoy() - 61) is null);
select pg_temp.contrato('CO', 'mar', pg_temp.hoy() - 70, 'planilla', 'entró antes');
select pg_temp.r('T07 si el ingreso se corrige para atrás, esos días usan la primera tarifa', pg_temp.rige('mar', pg_temp.hoy() - 70) = 1000);

-- ── C · contrato, casillas ──
select pg_temp.r('C01 cambiar la relación sin decir por qué: no; con motivo queda quién, qué y por qué', pg_temp.contrato('OW', 'mar', pg_temp.hoy() - 70, 'servicios')->>'detalle' = 'falta_motivo');
select pg_temp.contrato('OW', 'mar', pg_temp.hoy() - 70, 'servicios', 'factura ella');
select pg_temp.r('C02 el rastro del cambio de relación', exists (select 1 from public.per_cambios where ficha_id = pg_temp.k('mar') and por = pg_temp.k('OW') and motivo = 'factura ella' and detalle->'antes'->>'relacion' = 'planilla' and detalle->'despues'->>'relacion' = 'servicios'));
select pg_temp.r('C03 los avisos al seguro y a la Caja solo se piden en planilla', not pg_temp.ver('OW', 'mar')->'faltan' ? 'aviso_seguro');
select pg_temp.contrato('OW', 'mar', pg_temp.hoy() - 70, 'planilla', 'vuelve a planilla');
select pg_temp.r('C04 en planilla vuelven a pedirse', pg_temp.ver('OW', 'mar')->'faltan' @> '["aviso_seguro", "aviso_caja", "documento_visto", "banco_confirmar"]');
create function pg_temp.casilla(p_que text, p_f date) returns jsonb language sql as $f$ select pg_temp.como('CO', format('public.per_confirmar(%L, %L, %L, %L)', pg_temp.k('mar'), 'p327a', p_que, p_f)) $f$;
select pg_temp.casilla('seguro', pg_temp.hoy()), pg_temp.casilla('caja', pg_temp.hoy() - 1), pg_temp.casilla('documento', pg_temp.hoy());
select pg_temp.r('C05 marcadas con fecha salen de «Por completar»; una fecha futura, no', not pg_temp.ver('OW', 'mar')->'faltan' ?| array['aviso_seguro', 'aviso_caja', 'documento_visto'] and pg_temp.err(pg_temp.casilla('seguro', pg_temp.hoy() + 1)) = '22023');
select pg_temp.datos('OW', 'mar', '{"documento": "1-0000-0002"}');
select pg_temp.r('C06 cambiar el documento pide volver a verlo', pg_temp.ver('OW', 'mar')->'faltan' ? 'documento_visto');
select pg_temp.r('C07 uno vigente por persona y local', pg_temp.dir(format('insert into public.per_contratos (ficha_id, location_id, ingreso) values (%L, ''p327a'', current_date)', pg_temp.k('mar'))) = '23505');

select pg_temp.r('C08 el contrato, con la versión vieja, no pisa', pg_temp.contrato('OW', 'mar', pg_temp.hoy() - 70, 'socio', 'motivo', pg_temp.ver_n('mar') - 1)->>'detalle' = 'cambio');

-- ── B · banco ──
select pg_temp.r('B08 quien la cargó no la confirma, aunque no sea suya; y la pantalla lo sabe', pg_temp.conf('CO', 'mar')->>'error' ~ '^42501:la cuenta la confirma otra persona' and (pg_temp.ver('CO', 'mar')->'banco'->0->>'la_cargue')::boolean and not (pg_temp.ver('OW', 'mar')->'banco'->0->>'la_cargue')::boolean);
select pg_temp.r('B01 la cuenta nueva espera: no está confirmada', pg_temp.cuenta('mar', 'confirmada') is null and pg_temp.cuenta('mar', 'por_confirmar') is not null);
select pg_temp.conf('OW', 'mar');
select pg_temp.banco('CO', 'mar', '00000-00002');
select pg_temp.r('B02 un cambio no reemplaza a la confirmada hasta que lo confirmen', (select cuenta from public.per_banco where id = pg_temp.cuenta('mar', 'confirmada')) = 'CR00000000000000000001' and (select cuenta from public.per_banco where id = pg_temp.cuenta('mar', 'por_confirmar')) = '0000000002');
insert into _k327 (k, id) values ('vista', pg_temp.cuenta('mar', 'por_confirmar'));
select pg_temp.banco('CO', 'mar', '00000-00003');
select pg_temp.r('B03 si cargaron otra mientras la miraba, no confirma a ciegas', pg_temp.conf('OW', 'mar', true, pg_temp.k('vista'))->>'detalle' = 'cambio');
select pg_temp.conf('OW', 'mar', false);
select pg_temp.r('B04 «no vale» la descarta y sigue la confirmada', pg_temp.cuenta('mar', 'por_confirmar') is null and pg_temp.cuenta('mar', 'confirmada') is not null);
select pg_temp.banco('CO', 'mar', '00000-00004'); select pg_temp.conf('OW', 'mar');
select pg_temp.r('B05 confirmada la nueva, la vieja queda en la historia', (select cuenta from public.per_banco where id = pg_temp.cuenta('mar', 'confirmada')) = '0000000004' and (select count(*) = 4 from public.per_banco where ficha_id = pg_temp.k('mar')));
select pg_temp.alta('OW', 'conta', null, pg_temp.hoy() - 5, format(', %L', pg_temp.k('e_conta')));
select pg_temp.banco('CO', 'conta', '00000-00009');
select pg_temp.conf('OW', 'conta'); select pg_temp.banco('OW', 'conta', '00000-00008');
select pg_temp.r('B06 nadie confirma la suya, aunque la haya cargado otro', pg_temp.conf('CO', 'conta')->>'error' ~ '^42501:nadie confirma su propia cuenta' and pg_temp.cuenta('conta', 'confirmada') is not null);
select pg_temp.r('B07 un IBAN incompleto o la misma cuenta: no', pg_temp.err(pg_temp.banco('OW', 'mar', 'CR123')) = '22023' and pg_temp.banco('OW', 'mar', '0000000004')->>'detalle' = 'igual');

-- ── U · una persona, una ficha ──
select pg_temp.unir('OW', 'ana', 'e_ana2');
select pg_temp.r('U01 dos filas de Empleados quedan en una ficha, con los dos puestos', pg_temp.en_lista(pg_temp.lista('OW'), 'ANA')->'roles' = '["salonero", "cajero"]'::jsonb or pg_temp.en_lista(pg_temp.lista('OW'), 'ANA')->'roles' @> '["cajero", "salonero"]', pg_temp.en_lista(pg_temp.lista('OW'), 'ANA')::text);
select pg_temp.r('U02 la segunda fila deja de salir aparte', pg_temp.en_lista(pg_temp.lista('OW'), 'ANA CAJA') is null);
insert into _k327 (k, id) select 'e_sol', empleado_id from public.per_ficha_empleados where ficha_id = pg_temp.k('sol');
select pg_temp.unir('OW', 'luz', 'e_sol');
select pg_temp.r('U03 dos fichas de la misma persona se juntan; la otra deja de abrir y de avisar', pg_temp.err(pg_temp.ver('OW', 'sol')) = '42501' and jsonb_array_length(pg_temp.ver('OW', 'luz')->'empleados') = 2 and pg_temp.en_lista(pg_temp.lista('OW'), 'SOL') is null);
insert into _k327 (k, id) select 'e_mar', empleado_id from public.per_ficha_empleados where ficha_id = pg_temp.k('mar');
select pg_temp.r('U04 con tarifa o cuenta cargada no se junta callado', pg_temp.unir('OW', 'luz', 'e_mar')->>'detalle' = 'tiene_datos');
select pg_temp.alta('OW', 'betob', null, pg_temp.hoy() - 5, format(', %L', pg_temp.k('e_b')), 'p327b');
select pg_temp.unir('OW', 'luz', 'e_b');
select pg_temp.r('U05 la misma persona en dos locales: una ficha, un contrato vigente en cada uno, y cada encargado ve lo suyo', (select count(*) = 2 from public.per_contratos where ficha_id = pg_temp.k('luz') and salida is null) and pg_temp.err(pg_temp.ver('MB', 'luz', 'p327b')) is null
  and jsonb_array_length(pg_temp.ver('MB', 'luz', 'p327b')->'contratos') = 1 and pg_temp.err(pg_temp.ver('MB', 'luz', 'p327a')) = '42501');

-- el atajo: ficha inventada, cuenta confirmada por otro, y después se le suma la fila propia
insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_co2'), 'CONTA DOS', 'manager', 'p327a', pg_temp.k('CO')), (pg_temp.k('e_sin'), 'SIN LOCAL', 'cocina', null, null), (pg_temp.k('e_b2'), 'BRISA B', 'cocina', 'p327b', null);
select pg_temp.alta('CO', 'fan', 'fantasma', pg_temp.hoy() - 3); select pg_temp.banco('CO', 'fan', '00000-00077'); select pg_temp.conf('OW', 'fan');
select pg_temp.unir('OW', 'fan', 'e_co2');   -- la fila del contador la suma otra persona
select pg_temp.r('U06 al juntar, la cuenta confirmada vuelve a esperar, y quien la cargó sigue sin poder', pg_temp.cuenta('fan', 'confirmada') is null and pg_temp.cuenta('fan', 'por_confirmar') is not null and pg_temp.err(pg_temp.conf('CO', 'fan')) = '42501');
select pg_temp.conf('OW', 'fan'); select pg_temp.banco('CO', 'fan', '00000-00078');
insert into public.employees (id, full_name, role, location_id) values (pg_temp.k('e_f3'), 'FANTASMA TRES', 'cocina', 'p327a');
select pg_temp.alta('OW', 'f3', null, pg_temp.hoy() - 400, format(', %L', pg_temp.k('e_f3'))); select pg_temp.contrato('OW', 'f3', pg_temp.hoy() - 400, 'planilla');
select pg_temp.unir('OW', 'fan', 'e_f3');
select pg_temp.r('U07 si ya esperaba otra, queda esa y ninguna confirmada', pg_temp.cuenta('fan', 'confirmada') is null and (select cuenta from public.per_banco where id = pg_temp.cuenta('fan', 'por_confirmar')) = '0000000078');
select pg_temp.r('U08 al juntar dos que trabajan acá queda el ingreso más viejo y la relación ya cargada', (select ingreso = pg_temp.hoy() - 400 and relacion = 'planilla' from public.per_contratos where ficha_id = pg_temp.k('fan') and salida is null));
select pg_temp.r('U09 una fila sin local, o de otro local sin ficha allá, no se junta', pg_temp.unir('OW', 'luz', 'e_sin')->>'error' ~ 'no es de un local que veas' and pg_temp.unir('OW', 'luz', 'e_b2')->>'error' ~ 'primero abrile la ficha en su local');

-- ── S · baja y vuelta ──
select pg_temp.r('S01 la baja va del ingreso a 90 días para adelante, y pide motivo', pg_temp.err(pg_temp.baja('OW', 'mar', pg_temp.hoy() + 91, 'se fue')) = '22023' and pg_temp.baja('OW', 'mar', pg_temp.hoy(), ' ')->>'detalle' = 'falta_motivo');
select pg_temp.baja('OW', 'mar', pg_temp.hoy() - 1, 'se fue');
select pg_temp.r('S02 no se borra: queda inactiva en Empleados y con su historia', (select not is_active from public.employees where id = pg_temp.k('e_mar')) and pg_temp.en_lista(pg_temp.lista('OW'), 'MAR') @> '{"activa": false, "faltan": []}' and pg_temp.rige('mar', pg_temp.hoy() - 1) = 1000 and pg_temp.rige('mar', pg_temp.hoy()) is null);
select pg_temp.r('S03 de baja no se le carga tarifa ni otra baja', pg_temp.tarifa('OW', 'mar', 2000, null, pg_temp.hoy())->>'detalle' = 'de_baja' and pg_temp.baja('OW', 'mar', pg_temp.hoy(), 'otra vez')->>'detalle' = 'de_baja');
select pg_temp.r('S04 al crearla de nuevo, el documento avisa que ya tiene ficha y está de baja', pg_temp.alta('OW', 'mar_b', 'mar', pg_temp.hoy(), ', null, null, ''1-0000-0002''')->'misma' @> '{"nombre": "MAR", "activa": false}');
create function pg_temp.reac(p_q text) returns jsonb language plpgsql as $f$ declare v jsonb; begin
  update public.employees set is_active = true where id = pg_temp.k('e_mar'); v := pg_temp.en_lista(pg_temp.lista(p_q), 'MAR'); update public.employees set is_active = false where id = pg_temp.k('e_mar'); return v; end $f$;
select pg_temp.r('S08 si la activaron en Admin sin pasar por la ficha, lo dice a los dos', pg_temp.reac('OW') @> '{"activa": false, "faltan": ["reactivada"]}' and pg_temp.reac('MA')->'faltan' = '["reactivada"]');
select pg_temp.r('S05 no vuelve antes de haberse ido', pg_temp.err(pg_temp.volver('MA', 'mar', pg_temp.hoy() - 1)) = '22023');
select pg_temp.volver('MA', 'mar', pg_temp.hoy());
select pg_temp.r('S06 vuelve la MISMA ficha, activa, con dos períodos; relación y tarifa se vuelven a pedir', (select is_active from public.employees where id = pg_temp.k('e_mar')) and jsonb_array_length(pg_temp.ver('OW', 'mar')->'contratos') = 2 and pg_temp.ver('OW', 'mar')->'faltan' ? 'relacion');
select pg_temp.baja('OW', 'luz', pg_temp.hoy(), 'temporada'); select pg_temp.volver('OW', 'luz', pg_temp.hoy() + 1);
select pg_temp.r('S09 con dos filas, vuelve la principal y la ficha dice cuál sigue inactiva', (select count(*) = 1 from jsonb_array_elements(pg_temp.ver('MA', 'luz')->'empleados') x where x @> '{"nombre": "SOL", "activo": false}') and pg_temp.ver('MA', 'luz')->'empleados'->0 @> '{"nombre": "LUZ", "activo": true}');
insert into public.per_contratos (ficha_id, location_id, ingreso) values (pg_temp.k('ana'), 'p327b', pg_temp.hoy()); select pg_temp.baja('OW', 'ana', pg_temp.hoy(), 'pasa al otro local');
select pg_temp.r('S07 quien se fue y hoy trabaja en otro local ya no lo ve el encargado de acá; el dueño, sí', pg_temp.err(pg_temp.ver('MA', 'ana')) = '42501' and pg_temp.en_lista(pg_temp.lista('MA'), 'ANA') is null and pg_temp.err(pg_temp.ver('OW', 'ana')) is null);

-- ── D · la baja la pide el encargado y la da el dueño o el contador ──
select pg_temp.alta('OW', 'ped', 'pedro', pg_temp.hoy() - 40, ', null, null, ''PED-SECRETO''');
select pg_temp.r('D01 no la piden el salonero, el cajero, la cocina, el encargado de otro local, el que no tiene local, el inactivo ni anon', bool_and(pg_temp.err(pg_temp.pedir(q, 'ped', pg_temp.hoy(), 'se va')) = '42501' and pg_temp.err(pg_temp.pedir(q, 'ped', pg_temp.hoy(), 'se va', 'p327b')) = '42501') and pg_temp.pedida('ped') is null)
  from unnest(array['SA', 'CA', 'KA', 'MB', 'SN', 'IN', null]) q;
select pg_temp.r('D02 pide fecha del ingreso a 90 días, y motivo; el error no trae datos', bool_and(pg_temp.err(v) = '22023' or v->>'detalle' = 'falta_motivo') and bool_and(v::text !~ 'PED-|PEDRO' and v->>'pista' is null and coalesce(v->>'detalle', 'falta_motivo') = 'falta_motivo'), string_agg(v::text, ' | ')) from unnest(array[
  pg_temp.pedir('MA', 'ped', pg_temp.hoy() + 91, 'se va'), pg_temp.pedir('MA', 'ped', pg_temp.hoy() - 41, 'se va'), pg_temp.pedir('MA', 'ped', null, 'se va'), pg_temp.pedir('MA', 'ped', pg_temp.hoy(), ' x '), pg_temp.pedir('MA', 'ped', pg_temp.hoy(), repeat('x', 301))]) v;
select pg_temp.pedir('MA', 'ped', pg_temp.hoy() - 1, 'se va de viaje');
select pg_temp.r('D03 pedida: sigue activa en todo, con su contrato vigente', pg_temp.activa('ped') and exists (select 1 from public.per_contratos where ficha_id = pg_temp.k('ped') and salida is null) and pg_temp.en_lista(pg_temp.lista('MA'), 'PEDRO') @> '{"activa": true, "baja": {"estado": "pedida"}}');
select pg_temp.r('D04 «Por completar» lo dice a quien confirma; la ficha, a los dos', pg_temp.en_lista(pg_temp.lista('OW'), 'PEDRO')->'faltan'->>0 = 'baja_pedida' and pg_temp.en_lista(pg_temp.lista('CO'), 'PEDRO')->'faltan'->>0 = 'baja_pedida' and not pg_temp.en_lista(pg_temp.lista('MA'), 'PEDRO')->'faltan' ? 'baja_pedida'
  and pg_temp.ver('MA', 'ped')->'baja' @> '{"estado": "pedida", "mia": true, "motivo": "se va de viaje"}' and pg_temp.ver('OW', 'ped')->'baja' @> '{"estado": "pedida", "mia": false, "por": "Ficticio 327 MA"}');
select pg_temp.r('D05 una sola por persona y local, y el aviso no filtra nada', v->>'detalle' = 'ya_pedida' and v->>'error' = 'P0001:ya hay una baja pedida o confirmada para esta persona' and pg_temp.dir(format('insert into public.per_bajas_pedidas (ficha_id, location_id, salida, motivo, motivo_por, por) values (%L, ''p327a'', current_date, ''otra'', %L, %L)', pg_temp.k('ped'), pg_temp.k('MA'), pg_temp.k('MA'))) = '23505')
  from (select pg_temp.pedir('MA', 'ped', pg_temp.hoy(), 'otra vez') v) q;
select pg_temp.r('D06 el encargado no confirma ni rechaza; otro local, el personal y anon, nada', (select bool_and(pg_temp.err(pg_temp.resolver(q, 'ped', x, 'motivo')) = '42501') from unnest(array['MA', 'MB', 'SA', 'CA', 'KA', 'SN', 'IN', null]) q, unnest(array['confirmar', 'rechazar']) x)
  and (select bool_and(pg_temp.err(pg_temp.resolver(q, 'ped', 'retirar')) = '42501') from unnest(array['MB', 'SA', 'CA', 'KA', 'SN', 'IN', 'OW', 'CO', null]) q) and pg_temp.pedida('ped') is not null and pg_temp.activa('ped'));
select pg_temp.r('D07 rechazar pide decir por qué', pg_temp.resolver('OW', 'ped', 'rechazar', ' ')->>'detalle' = 'falta_motivo' and pg_temp.pedida('ped') is not null);
insert into _k327 (k, id) values ('viejo', pg_temp.pedida('ped')); select pg_temp.resolver('CO', 'ped', 'rechazar', 'terminá la semana');
select pg_temp.r('D08 rechazada: sigue activa, y el encargado lee por qué y quién', pg_temp.activa('ped') and pg_temp.ver('MA', 'ped')->'baja' @> '{"estado": "rechazada", "respuesta": "terminá la semana", "resuelta_por": "Ficticio 327 CO"}' and not pg_temp.ver('OW', 'ped')->'faltan' ? 'baja_pedida');
select pg_temp.r('D09 un pedido ya resuelto no se resuelve de nuevo', bool_and(pg_temp.resolver('OW', 'ped', x, 'motivo', pg_temp.k('viejo'))->>'detalle' = 'cambio')) from unnest(array['confirmar', 'rechazar']) x;
select pg_temp.pedir('MA', 'ped', pg_temp.hoy(), 'ahora sí'); select pg_temp.resolver('MA', 'ped', 'retirar');
select pg_temp.r('D10 quien la pidió la retira', pg_temp.pedida('ped') is null and pg_temp.activa('ped') and pg_temp.ver('OW', 'ped')->'baja' = 'null');
select pg_temp.pedir('MA', 'ped', pg_temp.hoy() - 2, 'se fue nomás'); select pg_temp.r('D11 el dueño no la pide: la da', pg_temp.err(pg_temp.pedir('OW', 'conta', pg_temp.hoy(), 'motivo')) = '22023');
select pg_temp.resolver('CO', 'ped', 'confirmar');
select pg_temp.r('D12 confirmada: baja con la fecha y el motivo pedidos, y queda quién pidió, quién confirmó y cuándo', not pg_temp.activa('ped') and (select salida = pg_temp.hoy() - 2 and salida_motivo = 'se fue nomás' from public.per_contratos where ficha_id = pg_temp.k('ped'))
  and exists (select 1 from public.per_bajas_pedidas where ficha_id = pg_temp.k('ped') and estado = 'hecha' and por = pg_temp.k('MA') and confirmada_por = pg_temp.k('CO') and confirmada_en is not null and resuelta_por = pg_temp.k('CO'))
  and exists (select 1 from public.per_cambios where ficha_id = pg_temp.k('ped') and accion = 'baja_pedir' and por = pg_temp.k('MA')) and exists (select 1 from public.per_cambios where ficha_id = pg_temp.k('ped') and accion = 'baja' and por = pg_temp.k('CO')));
select pg_temp.volver('OW', 'ped', pg_temp.hoy()); select pg_temp.pedir('MA', 'ped', pg_temp.hoy(), 'otra más');
select pg_temp.r('D13 con una pedida no se da otra directo: se confirma o se corrige esa', pg_temp.dar('OW', 'ped', pg_temp.hoy(), 'directa')->>'detalle' = 'ya_pedida' and pg_temp.activa('ped'));
-- preaviso: el último día es futuro
select pg_temp.r('D15 a 90 días sí, a 91 no, y el mensaje dice el tope', pg_temp.corregir('MA', 'ped', pg_temp.hoy() + 91, 'lejos')->>'error' = '22023:el último día puede ser hasta 90 días para adelante' and pg_temp.err(pg_temp.corregir('MA', 'ped', pg_temp.hoy() + 90, 'lejos')) is null);
insert into _k327 (k, id) values ('antes', pg_temp.pedida('ped')); select pg_temp.corregir('MA', 'ped', pg_temp.hoy() + 10, 'preaviso');
select pg_temp.r('D16 si el encargado corrige el pedido, el que el dueño tenía en pantalla ya no se confirma', pg_temp.resolver('OW', 'ped', 'confirmar', null, pg_temp.k('antes'))->>'detalle' = 'cambio' and pg_temp.ver('OW', 'ped')->'baja' @> jsonb_build_object('estado', 'pedida', 'salida', pg_temp.hoy() + 10));
select pg_temp.resolver('CO', 'ped', 'confirmar');
select pg_temp.r('D17 confirmada con el último día por delante: sigue activa y con contrato; dice hasta cuándo y quién confirmó', pg_temp.activa('ped') and exists (select 1 from public.per_contratos where ficha_id = pg_temp.k('ped') and salida is null)
  and pg_temp.ver('MA', 'ped')->'baja' @> jsonb_build_object('estado', 'programada', 'salida', pg_temp.hoy() + 10, 'por', 'Ficticio 327 MA', 'confirmada_por', 'Ficticio 327 CO') and not pg_temp.ver('OW', 'ped')->'faltan' ?| array['baja_pedida', 'baja_vencida']);
select pg_temp.r('D18 antes del último día nadie la cierra; el encargado no la anula ni la corrige', pg_temp.resolver('OW', 'ped', 'cerrar')->>'error' ~ '^22023:todavía no pasó' and pg_temp.resolver('MA', 'ped', 'cerrar')->>'error' ~ '^22023:todavía no pasó'
  and pg_temp.resolver('MA', 'ped', 'retirar')->>'error' ~ '^42501:ya está confirmada' and pg_temp.corregir('MA', 'ped', pg_temp.hoy() + 3, 'antes')->>'error' ~ '^42501:ya está confirmada');
select pg_temp.r('D19 otro local, el personal y anon no corrigen ni cierran', bool_and(pg_temp.err(pg_temp.corregir(q, 'ped', pg_temp.hoy() + 3, 'antes')) = '42501' and pg_temp.err(pg_temp.resolver(q, 'ped', 'cerrar')) = '42501')) from unnest(array['MB', 'SA', 'CA', 'KA', 'SN', 'IN', null]) q;
select pg_temp.corregir('OW', 'ped', pg_temp.hoy() + 12, 'se queda dos días más');
select pg_temp.r('D20 el dueño corrige una confirmada: vale la fecha nueva, no se pierde quién la pidió, y queda quién corrigió', pg_temp.activa('ped') and pg_temp.ver('OW', 'ped')->'baja' @> jsonb_build_object('estado', 'programada', 'salida', pg_temp.hoy() + 12, 'por', 'Ficticio 327 MA', 'confirmada_por', 'Ficticio 327 OW')
  and exists (select 1 from public.per_cambios where ficha_id = pg_temp.k('ped') and accion = 'baja_corregir' and por = pg_temp.k('OW') and detalle = jsonb_build_object('antes', pg_temp.hoy() + 10, 'salida', pg_temp.hoy() + 12)));
create temp table _dia on commit drop as select pg_temp.hoy() + 12 as d;
-- el borde del día, con la hora de Costa Rica (23:59 del 15 allá ya es el 16 en UTC)
select pg_temp.reloj(d, '23:59:59') from _dia;
select pg_temp.r('D21 23:59 del último día en Costa Rica: sigue activa, nadie la da por vencida y el encargado no la cierra', pg_temp.hoy() = d and pg_temp.activa('ped') and not pg_temp.en_lista(pg_temp.lista('OW'), 'PEDRO')->'faltan' ? 'baja_vencida' and pg_temp.err(pg_temp.resolver('MA', 'ped', 'cerrar')) = '22023') from _dia;
select pg_temp.reloj(d + 1, '00:00') from _dia;
select pg_temp.r('D22 a las 00:00 siguientes lo ven primero el dueño, el contador y el encargado, y sigue activa hasta que alguien toque', pg_temp.hoy() = d + 1 and pg_temp.activa('ped')
  and (select bool_and(pg_temp.en_lista(pg_temp.lista(q), 'PEDRO')->'faltan'->>0 = 'baja_vencida') from unnest(array['OW', 'CO', 'MA']) q)) from _dia;
select pg_temp.reloj(d + 5, '12:00') from _dia; select pg_temp.resolver('MA', 'ped', 'cerrar');
select pg_temp.r('D23 el encargado cierra con un toque una ya confirmada: la salida es el último día, no el día en que tocó', not pg_temp.activa('ped') and (select max(salida) = d from public.per_contratos where ficha_id = pg_temp.k('ped'))
  and exists (select 1 from public.per_bajas_pedidas where ficha_id = pg_temp.k('ped') and estado = 'hecha' and confirmada_por = pg_temp.k('OW') and resuelta_por = pg_temp.k('MA')) and pg_temp.resolver('OW', 'ped', 'cerrar', null, pg_temp.k('antes'))->>'detalle' = 'cambio') from _dia;
select pg_temp.reloj(null, null);
select pg_temp.alta('OW', 'dir', 'dira', pg_temp.hoy() - 20); select pg_temp.dar('OW', 'dir', pg_temp.hoy(), 'hoy es el último');
select pg_temp.r('D24 directa con último día hoy: trabaja hoy, y el dueño la puede cerrar ya', pg_temp.activa('dir') and pg_temp.ver('OW', 'dir')->'baja'->>'estado' = 'programada' and pg_temp.err(pg_temp.resolver('MA', 'dir', 'cerrar')) = '22023');
select pg_temp.resolver('CO', 'dir', 'retirar');
select pg_temp.r('D25 el dueño o el contador anulan una confirmada, y queda quién', pg_temp.activa('dir') and pg_temp.pedida('dir') is null and exists (select 1 from public.per_cambios where ficha_id = pg_temp.k('dir') and accion = 'baja_retirar' and por = pg_temp.k('CO') and (detalle->>'confirmada')::boolean));
select pg_temp.dar('OW', 'dir', pg_temp.hoy() + 20, 'preaviso'); select pg_temp.corregir('OW', 'dir', pg_temp.hoy() - 1, 'se fue antes');
select pg_temp.r('D26 corregida a un día que ya pasó: se cierra en el acto', not pg_temp.activa('dir') and (select salida = pg_temp.hoy() - 1 from public.per_contratos where ficha_id = pg_temp.k('dir')));
select pg_temp.alta('OW', 'pd2', 'pablo', pg_temp.hoy() - 3); select pg_temp.pedir('MA', 'pd2', pg_temp.hoy(), 'se va'); insert into _k327 (k, id) select 'e_pd2', empleado_id from public.per_ficha_empleados where ficha_id = pg_temp.k('pd2');
select pg_temp.r('D14 con una baja pedida no se junta callado', pg_temp.unir('OW', 'luz', 'e_pd2')->>'detalle' = 'tiene_datos');

-- ── N · lo que el encargado sabe de una baja ──
create function pg_temp.pedir_en(p_q text, p_f text, p_loc text, p_sal date, p_motivo text) returns jsonb language sql as $f$ select pg_temp.como(p_q, format('public.per_baja(%L, %L, %L, %L)', pg_temp.k(p_f), p_loc, p_sal, p_motivo)) $f$;
insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_jefe'), 'JEFA', 'manager', 'p327a', pg_temp.k('MA'));
select pg_temp.alta('OW', 'jefe', null, pg_temp.hoy() - 50, format(', %L', pg_temp.k('e_jefe'))); select pg_temp.alta('OW', 'otr', 'otro', pg_temp.hoy() - 50);
select pg_temp.dar('OW', 'otr', pg_temp.hoy() + 15, 'SECRETO-UNO');
select pg_temp.r('N01 la baja que cargó el dueño: el encargado ve solo la fecha', pg_temp.ver('MA', 'otr')->'baja' = jsonb_build_object('id', pg_temp.pedida('otr'), 'estado', 'programada', 'salida', pg_temp.hoy() + 15, 'mia', false)
  and pg_temp.en_lista(pg_temp.lista('MA'), 'OTRO')->'baja' = jsonb_build_object('id', pg_temp.pedida('otr'), 'estado', 'programada', 'salida', pg_temp.hoy() + 15), pg_temp.ver('MA', 'otr')->>'baja');
select pg_temp.r('N02 el motivo ajeno no sale por ninguna función del encargado, tampoco en sus errores', bool_and(v::text !~ 'SECRETO') and count(*) = 9, string_agg(v::text, ' | ') filter (where v::text ~ 'SECRETO')) from unnest(array[pg_temp.ver('MA', 'otr'), pg_temp.lista('MA'),
  pg_temp.pedir('MA', 'otr', pg_temp.hoy(), 'otra'), pg_temp.corregir('MA', 'otr', pg_temp.hoy(), 'otra'), pg_temp.resolver('MA', 'otr', 'retirar'), pg_temp.resolver('MA', 'otr', 'cerrar'), pg_temp.resolver('MA', 'otr', 'confirmar'),
  pg_temp.datos('MA', 'otr', '{"telefono": "80000021"}'), pg_temp.volver('MA', 'otr', pg_temp.hoy())]) v;
select pg_temp.dar('OW', 'jefe', pg_temp.hoy() + 15, 'SECRETO-DOS');
create function pg_temp.ficha_propia() returns jsonb language sql as $f$ select jsonb_build_object('ficha', pg_temp.ver('MA', 'jefe'), 'lista', pg_temp.en_lista(pg_temp.lista('MA'), 'JEFA')) $f$;
create temp table _n on commit drop as select pg_temp.ficha_propia() v;
select pg_temp.r('N03 en su propia ficha no ve nada de la baja; el dueño y el contador, sí', v->'ficha'->'baja' = 'null' and v->'lista'->'baja' = 'null' and v::text !~ 'SECRETO|baja_' and pg_temp.ver('OW', 'jefe')->'baja'->>'motivo' = 'SECRETO-DOS' and pg_temp.en_lista(pg_temp.lista('CO'), 'JEFA')->'baja'->>'estado' = 'programada', v::text) from _n;
create function pg_temp.toca_la_suya() returns text language sql as $f$ select string_agg(distinct x->>'error', '|') from unnest(array[pg_temp.pedir('MA', 'jefe', pg_temp.hoy(), 'me voy'), pg_temp.corregir('MA', 'jefe', pg_temp.hoy(), 'me voy', coalesce(pg_temp.pedida('jefe'), gen_random_uuid())),
  pg_temp.resolver('MA', 'jefe', 'retirar', null, coalesce(pg_temp.pedida('jefe'), gen_random_uuid())), pg_temp.resolver('MA', 'jefe', 'cerrar', null, coalesce(pg_temp.pedida('jefe'), gen_random_uuid()))]) x $f$;
create temp table _n4 on commit drop as select pg_temp.toca_la_suya() con;
select pg_temp.reloj(pg_temp.hoy() + 16, '09:00');
select pg_temp.r('N05 vencida, en la suya tampoco aparece, ni la cierra; el dueño la ve', pg_temp.ficha_propia()::text !~ 'SECRETO|baja_' and pg_temp.ficha_propia()->'ficha'->'baja' = 'null' and pg_temp.toca_la_suya() = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.en_lista(pg_temp.lista('OW'), 'JEFA')->'faltan'->>0 = 'baja_vencida', pg_temp.ficha_propia()::text);
select pg_temp.resolver('MA', 'otr', 'cerrar');
select pg_temp.r('N06 cerrar una ajena no le devuelve el motivo', not pg_temp.activa('otr') and pg_temp.ver('MA', 'otr')::text !~ 'SECRETO' and pg_temp.ver('OW', 'otr')::text ~ 'SECRETO-UNO');
select pg_temp.reloj(null, null);
select pg_temp.resolver('OW', 'jefe', 'retirar');
select pg_temp.r('N04 tocar la suya contesta lo mismo haya o no haya baja', con = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.toca_la_suya() = con, con) from _n4;
select pg_temp.dar('OW', 'jefe', pg_temp.hoy() - 1, 'SECRETO-TRES');
select pg_temp.r('N07 cerrada, la suya dice la salida y sigue sin el motivo', pg_temp.ver('MA', 'jefe')->'contratos'->0->>'salida' = (pg_temp.hoy() - 1)::text and pg_temp.ver('MA', 'jefe')::text !~ 'SECRETO');
select pg_temp.alta('OW', 'cor', 'corin', pg_temp.hoy() - 9); select pg_temp.pedir('MA', 'cor', pg_temp.hoy() + 5, 'lo que escribí'); select pg_temp.corregir('OW', 'cor', pg_temp.hoy() + 6, 'lo que escribí');
select pg_temp.r('N08 la que pidió él: lee su motivo, también si el dueño corrigió solo la fecha', pg_temp.ver('MA', 'cor')->'baja' @> '{"motivo": "lo que escribí", "mia": true, "confirmada_por": "Ficticio 327 OW"}');
select pg_temp.corregir('OW', 'cor', pg_temp.hoy() + 7, 'SECRETO-CUATRO');
select pg_temp.r('N09 si el dueño le cambió el motivo, el nuevo no le llega', pg_temp.ver('MA', 'cor')->'baja' @> jsonb_build_object('motivo', null, 'mia', true, 'salida', pg_temp.hoy() + 7) and pg_temp.ver('MA', 'cor')::text !~ 'SECRETO' and pg_temp.ver('CO', 'cor')->'baja'->>'motivo' = 'SECRETO-CUATRO');
create function pg_temp.rechazada_ajena() returns jsonb language plpgsql as $f$ declare v jsonb; begin perform pg_temp.alta('OW', 'rea', 'rea', pg_temp.hoy() - 9); insert into public.per_bajas_pedidas (ficha_id, location_id, salida, motivo, motivo_por, por) values (pg_temp.k('rea'), 'p327a', pg_temp.hoy(), 'SECRETO-CINCO', pg_temp.k('MB'), pg_temp.k('MB'));
  perform pg_temp.resolver('OW', 'rea', 'rechazar', 'SECRETO-SEIS'); v := pg_temp.ver('MA', 'rea'); return v; end $f$;
create temp table _n10 on commit drop as select pg_temp.rechazada_ajena() v;
select pg_temp.r('N10 el pedido de otro encargado que rechazaron no le dice nada', v->'baja' = 'null' and v::text !~ 'SECRETO') from _n10;
-- V: nadie resuelve lo suyo, con ningún rol
insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_due'), 'DUEÑA', 'manager', 'p327a', pg_temp.k('OW')), (pg_temp.k('e_con'), 'CONTADORA', 'manager', 'p327a', pg_temp.k('CO'));
create temp table _v1 on commit drop as select not exists (select 1 from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where e.profile_id = pg_temp.k('OW')) as sin_ficha, pg_temp.alta('OW', 'libre', 'libre', pg_temp.hoy() - 9) a;
select pg_temp.dar('OW', 'libre', pg_temp.hoy() - 1, 'se fue');
select pg_temp.r('V01 el dueño sin ficha ligada sigue pudiendo todo: alta, baja y vuelta', sin_ficha and pg_temp.err(a) is null and pg_temp.err(pg_temp.volver('OW', 'libre', pg_temp.hoy())) is null and pg_temp.activa('libre')) from _v1;
select pg_temp.alta('CO', 'due', null, pg_temp.hoy() - 50, format(', %L', pg_temp.k('e_due'))); select pg_temp.alta('OW', 'con', null, pg_temp.hoy() - 50, format(', %L', pg_temp.k('e_con')));
create function pg_temp.vuelve(p_q text, p_f text) returns text language sql as $f$ select pg_temp.volver(p_q, p_f, pg_temp.hoy() + 1)->>'error' $f$;
create temp table _v2 on commit drop as select q, f, pg_temp.vuelve(q, f) activa from (values ('OW', 'due'), ('CO', 'con'), ('MA', 'jefe')) x(q, f);
select pg_temp.dar('CO', 'due', pg_temp.hoy() + 9, 'SECRETO-V'); select pg_temp.dar('OW', 'con', pg_temp.hoy() + 9, 'SECRETO-V'); select pg_temp.volver('OW', 'jefe', pg_temp.hoy()); select pg_temp.dar('OW', 'jefe', pg_temp.hoy() + 9, 'SECRETO-V');
create temp table _v3 on commit drop as select q, f, pg_temp.vuelve(q, f) pendiente from _v2;
select pg_temp.r('V02 el dueño y el contador no anulan, rechazan ni corrigen la suya si no la pidieron', bool_and(pg_temp.resolver(q, f, 'retirar')->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.corregir(q, f, pg_temp.hoy() + 40, 'me quedo')->>'error' = '42501:en tu propia ficha esto lo hace otra persona') and count(*) = 2)
  from (values ('OW', 'due'), ('CO', 'con')) x(q, f);
select pg_temp.r('V03 las bajas siguen en pie, y otra persona sí las anula', (select count(*) = 3 from public.per_bajas_pedidas where estado = 'programada' and motivo = 'SECRETO-V') and pg_temp.err(pg_temp.resolver('CO', 'due', 'retirar')) is null);
-- la regla sola: pedir la propia, y retirarla mientras nadie más la tocó
create temp table _v4 on commit drop as select pg_temp.dar('OW', 'due', pg_temp.hoy() + 90, 'me voy') d, pg_temp.pedir('OW', 'due', pg_temp.hoy() + 90, 'me voy') p;
select pg_temp.r('V04 el dueño con ficha no se da la baja directo: la pide, y queda pedida', d->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and p->'baja' @> '{"estado": "pedida", "mia": true}', d::text) from _v4;
select pg_temp.r('V13 no la confirma, corrige, rechaza ni cierra él; la retira, sí', (select bool_and(pg_temp.resolver('OW', 'due', x, 'motivo')->>'error' = '42501:en tu propia ficha esto lo hace otra persona') from unnest(array['confirmar', 'rechazar', 'cerrar']) x) and pg_temp.corregir('OW', 'due', pg_temp.hoy() + 40, 'otra')->>'error' = '42501:en tu propia ficha esto lo hace otra persona'
  and pg_temp.err(pg_temp.resolver('OW', 'due', 'retirar')) is null and pg_temp.pedida('due') is null);
-- lo que encontró el verificador: la carga a 90 días, el otro la corrige a 5, y la quiere anular o correr
select pg_temp.resolver('OW', 'con', 'retirar'); select pg_temp.pedir('CO', 'con', pg_temp.hoy() + 90, 'me voy'); select pg_temp.corregir('OW', 'con', pg_temp.hoy() + 5, 'se va antes');
select pg_temp.r('V14 si otro la corrigió o la confirmó, ya no la toca aunque la haya pedido él', pg_temp.ver('CO', 'con')->'baja' @> jsonb_build_object('estado', 'programada', 'mia', true, 'salida', pg_temp.hoy() + 5) and pg_temp.resolver('CO', 'con', 'retirar')->>'error' = '42501:en tu propia ficha esto lo hace otra persona'
  and pg_temp.corregir('CO', 'con', pg_temp.hoy() + 60, 'me quedo')->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and (select salida = pg_temp.hoy() + 5 from public.per_bajas_pedidas where id = pg_temp.pedida('con')));
select pg_temp.resolver('OW', 'con', 'retirar'); select pg_temp.pedir('CO', 'con', pg_temp.hoy() + 9, 'SECRETO-V'); select pg_temp.resolver('OW', 'con', 'confirmar');
select pg_temp.r('V15 confirmada tal cual por otro, tampoco la retira', pg_temp.resolver('CO', 'con', 'retirar')->>'error' = '42501:en tu propia ficha esto lo hace otra persona');
select pg_temp.r('V16 el encargado no pide la suya: el «ya hay una» le contaría la que cargó otro', pg_temp.pedir('MA', 'jefe', pg_temp.hoy(), 'me voy')->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.pedida('jefe') is not null);
-- un único dueño con ficha y sin contador: qué salida tiene
create function pg_temp.solo() returns text language plpgsql as $f$ declare v text; begin
  update public.profiles set is_active = false where role in ('owner', 'contador') and id <> pg_temp.k('OW'); perform pg_temp.pedir('OW', 'due', pg_temp.hoy(), 'me voy');
  v := concat_ws(' ', pg_temp.activa('due'), pg_temp.err(pg_temp.resolver('OW', 'due', 'confirmar')), coalesce(pg_temp.err(pg_temp.resolver('OW', 'due', 'retirar')), 'retira')); perform pg_temp.pedir('OW', 'due', pg_temp.hoy() - 1, 'me voy');
  update public.employees set profile_id = null where id = pg_temp.k('e_due'); v := concat_ws(' ', v, coalesce(pg_temp.err(pg_temp.resolver('OW', 'due', 'confirmar')), 'confirma'), pg_temp.activa('due'), coalesce(pg_temp.err(pg_temp.volver('OW', 'due', pg_temp.hoy())), 'vuelve')); raise exception '%', v;
exception when others then return sqlerrm; end $f$;
create temp table _v17 on commit drop as select pg_temp.solo() v;
select pg_temp.r('V17 un único dueño con ficha: sigue activo, retira su pedido, y si se desvincula en Admin la resuelve', v = 't 42501 retira confirma f vuelve', v) from _v17;
select pg_temp.dar('CO', 'due', pg_temp.hoy() - 1, 'cierre'); select pg_temp.corregir('OW', 'con', pg_temp.hoy() - 1, 'cierre'); select pg_temp.corregir('OW', 'jefe', pg_temp.hoy(), 'cierre'); select pg_temp.resolver('OW', 'jefe', 'cerrar');
select pg_temp.r('V05 nadie se reactiva, con ningún rol; y el texto es el mismo trabajando, con una baja pendiente o ya de baja', count(*) = 3 and bool_and(not pg_temp.activa(b.f) and a.activa = '42501:en tu propia ficha esto lo hace otra persona' and b.pendiente = a.activa and pg_temp.vuelve(b.q, b.f) = a.activa and not pg_temp.activa(b.f)),
  string_agg(concat_ws(' / ', b.q, a.activa, b.pendiente, pg_temp.vuelve(b.q, b.f)), ' | ')) from _v2 a join _v3 b using (q);
select pg_temp.r('V06 el dueño con su ficha de baja sigue pudiendo todo en las demás', pg_temp.err(pg_temp.volver('OW', 'con', pg_temp.hoy() + 1)) is null and pg_temp.err(pg_temp.tarifa('OW', 'con', 1000, null)) is null and pg_temp.err(pg_temp.dar('OW', 'con', pg_temp.hoy() + 1, 'otra vez')) is null);
select pg_temp.r('V07 y a él lo reactiva otra persona', pg_temp.err(pg_temp.volver('CO', 'due', pg_temp.hoy())) is null and pg_temp.activa('due'));
create function pg_temp.pide_otro(p_que text) returns text language plpgsql as $f$ declare v text; begin insert into public.per_bajas_pedidas (ficha_id, location_id, salida, motivo, motivo_por, por) values (pg_temp.k('due'), 'p327a', pg_temp.hoy(), 'pedida', pg_temp.k('MA'), pg_temp.k('MA'));
  v := pg_temp.resolver('OW', 'due', p_que, 'me quedo')->>'error'; delete from public.per_bajas_pedidas where ficha_id = pg_temp.k('due') and estado in ('pedida', 'rechazada'); return v; end $f$;
create temp table _v8 on commit drop as select pg_temp.pide_otro('rechazar') v;
select pg_temp.r('V08 el dueño no rechaza la baja que le pidió un encargado', v = '42501:en tu propia ficha esto lo hace otra persona', v) from _v8;
-- volver a quedar activo sin que otra persona lo haga: por juntar o por abrir otra ficha
select pg_temp.resolver('OW', 'con', 'retirar');
create function pg_temp.con_de_baja() returns void language plpgsql as $f$ begin perform pg_temp.dar('OW', 'con', pg_temp.hoy() + 1, 'se fue'); perform pg_temp.reloj(pg_temp.hoy() + 1, '12:00'); perform pg_temp.resolver('OW', 'con', 'cerrar'); perform pg_temp.reloj(null, null); end $f$;
select pg_temp.con_de_baja();
create function pg_temp.trabaja(p_f text) returns boolean language sql as $f$ select exists (select 1 from public.per_contratos where ficha_id = pg_temp.k(p_f) and salida is null) $f$;
insert into public.employees (id, full_name, role, location_id) values (pg_temp.k('e_gho'), 'GHOST', 'cocina', 'p327a'), (pg_temp.k('e_gh2'), 'GHOST DOS', 'cocina', 'p327a');
select pg_temp.alta('CO', 'gho', null, pg_temp.hoy() - 3, format(', %L', pg_temp.k('e_gho')));
create temp table _v9 on commit drop as select pg_temp.trabaja('con') antes, pg_temp.unir('CO', 'con', 'e_gho')->>'error' a, pg_temp.unir('CO', 'gho', 'e_con')->>'error' b, pg_temp.unir('CO', 'con', 'e_gh2')->>'error' c, pg_temp.unir('MA', 'jefe', 'e_gho')->>'error' d, pg_temp.unir('OW', 'due', 'e_gho')->>'error' e;
select pg_temp.r('V09 nadie se junta a una ficha que trabaja, de ningún lado: su ficha o su fila, con cualquier rol', not antes and a = '42501:en tu propia ficha esto lo hace otra persona' and b = a and c = a and d ~ '^42501' and e = a and not pg_temp.trabaja('con'), concat_ws(' | ', antes, a, b, c, d, e)) from _v9;
select pg_temp.r('V10 el texto es el mismo trabajando o de baja, y sus filas no se ofrecen', pg_temp.unir('OW', 'due', 'e_gh2')->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.ver('CO', 'con')->'sumables' = '[]' and not exists (select 1 from jsonb_array_elements(pg_temp.ver('CO', 'gho')->'sumables') x where x->>'nombre' = 'CONTADORA'));
insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_con3'), 'CONTADORA TRES', 'manager', 'p327a', pg_temp.k('CO'));
create temp table _v11 on commit drop as select pg_temp.alta('CO', 'con3', null, pg_temp.hoy(), format(', %L', pg_temp.k('e_con3'))) v;
insert into public.employees (id, full_name, role, location_id) values (pg_temp.k('e_suelta'), 'SUELTA', 'cocina', 'p327a'); select pg_temp.unir('OW', 'con', 'e_suelta');
select pg_temp.r('V18 una fila sin vincular que ya está en su ficha también es suya', pg_temp.unir('CO', 'gho', 'e_suelta')->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.err(pg_temp.ver('OW', 'con')) is null);
select pg_temp.r('V11 con su ficha de baja, no se abre otra sobre otra fila suya; otra persona, sí', v->>'error' = '42501:en tu propia ficha esto lo hace otra persona' and pg_temp.err(pg_temp.alta('OW', 'con4', null, pg_temp.hoy(), format(', %L', pg_temp.k('e_con3')))) is null, v::text) from _v11;
insert into auth.users (id, raw_user_meta_data) values (pg_temp.k('C2'), '{"full_name": "Ficticio 327 C2"}'); update public.profiles set role = 'contador', is_active = true where id = pg_temp.k('C2');
insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_c2'), 'CONTADORA NUEVA', 'manager', 'p327a', pg_temp.k('C2'));
select pg_temp.r('V12 quien todavía no tiene ficha sí abre la primera: no estaba de baja', pg_temp.err(pg_temp.alta('C2', 'c2f', null, pg_temp.hoy() - 5, format(', %L', pg_temp.k('e_c2')))) is null);
-- N2: puede entrar
insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_ent'), 'ENTRA', 'cajero', 'p327a', pg_temp.k('CA')); select pg_temp.alta('OW', 'ent', null, pg_temp.hoy() - 9, format(', %L', pg_temp.k('e_ent')));
select pg_temp.r('N11 mientras trabaja no avisa nada del acceso', pg_temp.ver('OW', 'ent')->'acceso_app' = 'null' and pg_temp.en_lista(pg_temp.lista('OW'), 'ENTRA')->'acceso_app' = 'null'); select pg_temp.dar('OW', 'ent', pg_temp.hoy() - 1, 'se fue');
select pg_temp.r('N12 de baja y con la cuenta activa: lo dice al dueño y al contador, no al encargado, y no la corta', pg_temp.ver('OW', 'ent')->>'acceso_app' = 'si' and pg_temp.ver('CO', 'ent')->>'acceso_app' = 'si' and not pg_temp.ver('MA', 'ent') ? 'acceso_app' and pg_temp.en_lista(pg_temp.lista('CO'), 'ENTRA')->>'acceso_app' = 'si' and pg_temp.en_lista(pg_temp.lista('MA'), 'ENTRA')->'acceso_app' = 'null' and (select is_active from public.profiles where id = pg_temp.k('CA')));
update public.profiles set is_active = false where id = pg_temp.k('CA'); select pg_temp.r('N13 con la cuenta cortada, no; sin cuenta vinculada, no se sabe y se dice', pg_temp.ver('OW', 'ent')->>'acceso_app' = 'no' and pg_temp.ver('OW', 'otr')->>'acceso_app' = 'no_se' and pg_temp.en_lista(pg_temp.lista('OW'), 'OTRO')->>'acceso_app' = 'no_se'); update public.profiles set is_active = true where id = pg_temp.k('CA');
insert into public.per_contratos (ficha_id, location_id, ingreso) values (pg_temp.k('ent'), 'p327b', pg_temp.hoy()); select pg_temp.r('N14 si trabaja en otro local, tampoco', pg_temp.ver('OW', 'ent')->'acceso_app' = 'null' and pg_temp.en_lista(pg_temp.lista('OW'), 'ENTRA')->'acceso_app' = 'null');
-- N3 y N4: por persona y local
insert into public.per_contratos (ficha_id, location_id, ingreso) values (pg_temp.k('cor'), 'p327b', pg_temp.hoy() - 9);
select pg_temp.r('N15 la baja de un local no sale en la lista ni en la ficha del otro, ni la frena', pg_temp.en_lista(pg_temp.lista('OW', 'p327b'), 'CORIN')->'baja' = 'null' and pg_temp.en_lista(pg_temp.lista('MB', 'p327b'), 'CORIN')->'baja' = 'null' and pg_temp.ver('OW', 'cor', 'p327b')->'baja' = 'null'
  and pg_temp.en_lista(pg_temp.lista('OW'), 'CORIN')->'baja'->>'estado' = 'programada');
select pg_temp.pedir_en('OW', 'cor', 'p327b', pg_temp.hoy() + 30, 'deja el otro local');
select pg_temp.r('N16 una viva en cada local, y cada una por su lado', (select count(*) = 2 from public.per_bajas_pedidas where ficha_id = pg_temp.k('cor') and estado = 'programada') and pg_temp.en_lista(pg_temp.lista('OW', 'p327b'), 'CORIN')->'baja'->>'salida' = (pg_temp.hoy() + 30)::text
  and pg_temp.pedir_en('OW', 'cor', 'p327b', pg_temp.hoy(), 'otra')->>'detalle' = 'ya_pedida');
delete from public.per_bajas_pedidas where ficha_id = pg_temp.k('cor') and location_id = 'p327b'; delete from public.per_contratos where ficha_id = pg_temp.k('cor') and location_id = 'p327b';
-- N6
select pg_temp.r('N17 el ingreso no queda después del último día de una baja viva; el mismo día, sí', pg_temp.contrato('OW', 'cor', pg_temp.hoy() + 8, null, 'motivo')->>'error' ~ '^22023:el ingreso no puede ser después del último día' and pg_temp.err(pg_temp.contrato('OW', 'cor', pg_temp.hoy() + 7, null, 'motivo')) is null);

-- ── M · mínimos ──
create function pg_temp.min(p_m numeric, p_d date) returns jsonb language sql as $f$ select pg_temp.como('CO', format('public.per_minimo_guardar(%L, %L, %L, %s, %L)', 'p327a', 'cocina', 'Decreto ficticio', p_m, p_d)) $f$;
select pg_temp.r('M01 no viene ningún valor cargado', not exists (select 1 from public.salarios_minimos));
select pg_temp.min(240000, pg_temp.hoy() - 300); select pg_temp.min(480000, pg_temp.hoy() + 4);
select pg_temp.r('M02 la ficha muestra el que rige hoy, no el del año que viene', (pg_temp.ver('MA', 'mar')->'minimo'->>'por_mes')::numeric = 240000);

-- ── Mutaciones: rompo una cosa y el chequeo tiene que caer ──
create temp table _m327 (mut text, cae boolean) on commit drop;
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean; v_antes boolean; v_e text; begin
  begin execute 'select (' || p_chequeo || ')' into v_antes; raise exception 'X'; exception when others then if sqlerrm <> 'X' then v_antes := false; end if; end;
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then v_e := sqlerrm; end;
  insert into _m327 values (p_nombre || case when v_antes is not true then ' (el chequeo no se cumple sin mutar)' when v_e like 'MUT:%' then '' else ' (' || left(v_e, 90) || ')' end, coalesce(v_antes and v_e = 'MUT:cae', false));
end $f$;
select pg_temp.banco('CO', 'mar', '00000-00005'); select pg_temp.banco('OW', 'conta', '00000-00010');
select pg_temp.mutar('X01 cualquier local', '_per_acceso(text)', 'public.puede_ver_local_estricto(p_local) is not true', 'false', $$pg_temp.err(pg_temp.lista('MB')) = '42501'$$);
select pg_temp.mutar('X02 sin rol y sin mirar el local, el nulo es sí', '_per_acceso(text)', $$select case when public.puede_ver_local_estricto(p_local) is not true then null
              when r in ('owner', 'contador') then 'todo'$$, $$select case when r is null or r in ('owner', 'contador') then 'todo'$$, $$pg_temp.err(pg_temp.lista('IN')) = '42501'$$);
select pg_temp.mutar('X03 el salonero entra como encargado', '_per_acceso(text)', $$when r = 'manager' then$$, $$when r is not null then$$, $$pg_temp.err(pg_temp.ver('SA', 'mar')) = '42501'$$);
select pg_temp.mutar('X04 el encargado recibe el banco', 'public.per_ficha(uuid,text)', $$if v_acc is distinct from 'todo' then return v; end if;$$, '', $$not pg_temp.ver('MA', 'mar') ? 'banco'$$);
select pg_temp.mutar('X05 el encargado recibe la relación', 'public.per_ficha(uuid,text)', $$case when v_acc = 'todo' then jsonb_build_object('salida_motivo'$$, $$case when true then jsonb_build_object('salida_motivo'$$, $$pg_temp.ver('MA', 'mar')::text !~ 'relacion'$$);
select pg_temp.mutar('X06 lo que falta le cuenta al encargado lo del banco', 'public.per_ficha(uuid,text)', $$public._per_faltan(p_ficha, p_local, v_acc = 'todo')$$, 'public._per_faltan(p_ficha, p_local, true)', $$not pg_temp.ver('MA', 'mar')->'faltan' ? 'banco_confirmar'$$);
create function pg_temp.baja_ajena() returns boolean language plpgsql as $f$ begin perform pg_temp.baja('OW', 'conta', pg_temp.hoy(), 'se fue'); return pg_temp.err(pg_temp.ver('OW', 'conta', 'p327b')) = '42501'; end $f$;
select pg_temp.mutar('X07 una ficha se abre desde un local que no es el suyo', '_per_acceso_ficha(uuid,text)', 'when not exists (select 1 from public.per_contratos c where c.ficha_id = p_ficha and c.location_id = p_local) then null', '', 'pg_temp.baja_ajena()');
select pg_temp.mutar('X08 el encargado sigue viendo a quien pasó a otro local', '_per_acceso_ficha(uuid,text)', $$when a = 'encargado' and$$, $$when false and$$, $$pg_temp.err(pg_temp.ver('MA', 'ana')) = '42501'$$);
select pg_temp.mutar('X09 el encargado escribe lo del dueño', '_per_porton(text,uuid,boolean)', $$if p_solo_todo is not false and v is distinct from 'todo' then$$, 'if false then', $$pg_temp.err(pg_temp.tarifa('MA', 'mar', 9, null, pg_temp.hoy())) = '42501'$$);
select pg_temp.mutar('X10 el portón no mira el acceso', '_per_porton(text,uuid,boolean)', 'if v is null then', 'if false then', $$pg_temp.datos('SA', 'mar', '{"telefono": "80000009"}')->>'error' ~ 'sin acceso al personal'$$);
select pg_temp.mutar('X11 el encargado cambia el documento', 'public.per_datos_guardar(uuid,text,integer,jsonb,boolean)', $$if v_acc is distinct from 'todo' and$$, 'if false and', $$pg_temp.err(pg_temp.datos('MA', 'luz', '{"documento": "9-9999"}')) = '42501'$$);
select pg_temp.mutar('X12 se pisa lo que otro cambió', 'public.per_datos_guardar(uuid,text,integer,jsonb,boolean)', 'f.version is distinct from p_version', 'false', $$pg_temp.datos('OW', 'luz', '{"telefono": "80000006"}', false, 1)->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X13 el documento repetido se acepta insistiendo', 'public.per_alta(text,uuid,text,text,date,uuid,text,text,numeric,numeric,boolean)', $$(v_misma->>'por' = 'documento' or p_otra_persona is not true)$$, '(p_otra_persona is not true)', $$pg_temp.alta('OW', 'xm', 'otra', pg_temp.hoy(), ', null, null, ''1-0000-0002'', null, null, true') ? 'misma'$$);
select pg_temp.mutar('X14 el aviso le cuenta de quién es a otro local', '_per_misma(text,uuid,text,text)', 'public._per_acceso_ficha(f.id, p_local) is not null as ve', 'true as ve', $$pg_temp.alta('MB', 'xz', 'zoe', pg_temp.hoy(), ', null, ''80000002''', 'p327b')->'misma'->>'nombre' is null$$);
select pg_temp.mutar('X15 la tarifa futura rige ya', '_per_tarifa_en(uuid,text,date,uuid)', 'and t.desde <= p_dia', '', $$pg_temp.rige('mar', pg_temp.hoy()) = 1000$$);
select pg_temp.mutar('X16 el ingreso corregido deja días sin tarifa', '_per_tarifa_en(uuid,text,date,uuid)', 'if not found then', 'if false then', $$pg_temp.rige('mar', pg_temp.hoy() - 70) = 1000$$);
select pg_temp.mutar('X17 la del puesto no gana', '_per_tarifa_en(uuid,text,date,uuid)', 'order by (t.puesto_id is not null) desc, t.desde desc', 'order by t.puesto_id is not null, t.desde desc', $$pg_temp.rige('mar', pg_temp.hoy(), 'h_barra') = 1800$$);
create function pg_temp.primera() returns boolean language plpgsql as $f$ begin perform pg_temp.alta('OW', 'pri', 'pri', pg_temp.hoy() - 20); perform pg_temp.tarifa('OW', 'pri', 700, null, pg_temp.hoy());
  return (select min(desde) = pg_temp.hoy() - 20 from public.per_tarifas where ficha_id = pg_temp.k('pri')); end $f$;
select pg_temp.mutar('X18 la primera rige desde hoy', 'public.per_tarifa_guardar(uuid,text,integer,numeric,numeric,date,uuid)', 'then v_desde := c.ingreso; end if;', 'then null; end if;', 'pg_temp.primera()');
select pg_temp.mutar('X19 cada uno confirma su cuenta', 'public.per_banco_confirmar(uuid,text,uuid,boolean)', 'p_vale and public._per_es_mia(p_ficha)', 'false', $$pg_temp.err(pg_temp.conf('CO', 'conta')) = '42501'$$);
create function pg_temp.no_ciega() returns boolean language plpgsql as $f$ declare v jsonb; begin v := pg_temp.conf('OW', 'mar', true, pg_temp.k('vista')); return v->>'detalle' = 'cambio'; end $f$;
select pg_temp.mutar('X20 confirma una cuenta que ya no espera', 'public.per_banco_confirmar(uuid,text,uuid,boolean)', $$and ficha_id = p_ficha and estado = 'por_confirmar' for update$$, 'for update', 'pg_temp.no_ciega()');
select pg_temp.mutar('X21 la relación cambia sin motivo', 'public.per_contrato_guardar(uuid,text,integer,date,text,text)', '(v_motivo is null or length(v_motivo) not between 3 and 300)', 'false', $$pg_temp.contrato('OW', 'conta', pg_temp.hoy() - 6, 'socio')->>'detalle' = 'falta_motivo'$$);
create function pg_temp.vale_baja() returns boolean language plpgsql as $f$ begin perform pg_temp.baja('OW', 'conta', pg_temp.hoy(), 'se fue'); return (select not is_active from public.employees where id = pg_temp.k('e_conta')); end $f$;
select pg_temp.mutar('X22 la baja deja a la persona activa', '_per_cerrar_baja(uuid)', 'set is_active = false', 'set is_active = true', 'pg_temp.vale_baja()');
create function pg_temp.vence_visto() returns boolean language plpgsql as $f$ begin perform pg_temp.casilla('documento', pg_temp.hoy()); perform pg_temp.datos('OW', 'mar', '{"documento_vence": "2030-01-01"}'); return pg_temp.ver('OW', 'mar')->'faltan' ? 'documento_visto'; end $f$;
select pg_temp.mutar('X23 el documento nuevo queda «visto»', 'public.per_datos_guardar(uuid,text,integer,jsonb,boolean)', $$case when 'documento' = any (v_que) then null else documento_visto_en end$$, 'documento_visto_en', 'pg_temp.vence_visto()');
create function pg_temp.unir_pri() returns boolean language plpgsql as $f$ begin perform pg_temp.primera(); delete from _k327 where k = 'e_pri';
  insert into _k327 (k, id) select 'e_pri', empleado_id from public.per_ficha_empleados where ficha_id = pg_temp.k('pri'); return pg_temp.unir('OW', 'luz', 'e_pri')->>'detalle' = 'tiene_datos'; end $f$;
select pg_temp.mutar('X24 se juntan fichas con tarifas y se pierden', 'public.per_unir(uuid,text,uuid)', 'if exists (select 1 from public.per_tarifas where ficha_id = v_otra) or', 'if false and', 'pg_temp.unir_pri()');
select pg_temp.mutar('X25 datos sin revisar: el mensaje ya no dice qué', 'public.per_datos_guardar(uuid,text,integer,jsonb,boolean)', 'perform public._per_revisar(n);', '', $$pg_temp.datos('MA', 'luz', '{"emergencia_nombre": "x"}')->>'error' ~ 'contacto de emergencia'$$);
select pg_temp.mutar('X26 sin la red, lo que frena la tabla trae la fila entera', 'public.per_datos_guardar(uuid,text,integer,jsonb,boolean)', 'exception when integrity_constraint_violation then', 'exception when division_by_zero then', $$pg_temp.solo_red()->>'detalle' is null$$);
select pg_temp.mutar('X27 el alta no revisa', 'public.per_alta(text,uuid,text,text,date,uuid,text,text,numeric,numeric,boolean)', 'perform public._per_revisar(n);', '', $$pg_temp.alta('MA', 'xt', 'zeta', pg_temp.hoy(), ', null, ''123''')->>'error' ~ 'le faltan números'$$);
select pg_temp.mutar('X28 confirma quien la cargó', 'public.per_banco_confirmar(uuid,text,uuid,boolean)', 'if p_vale and exists (select 1 from public.per_banco where id = p_cuenta and por = auth.uid())', 'if false', $$pg_temp.err(pg_temp.conf('CO', 'mar')) = '42501'$$);
create function pg_temp.atajo() returns boolean language plpgsql as $f$ begin delete from _k327 where k in ('at', 'e_at'); insert into public.employees (id, full_name, role, location_id) values (pg_temp.k('e_at'), 'ATAJO', 'cocina', 'p327a');
  perform pg_temp.alta('CO', 'at', 'at', pg_temp.hoy()); perform pg_temp.banco('CO', 'at', '00000-00099'); perform pg_temp.conf('OW', 'at'); if pg_temp.cuenta('at', 'confirmada') is null then return null; end if;
  perform pg_temp.unir('CO', 'at', 'e_at'); return pg_temp.cuenta('at', 'confirmada') is null; end $f$;
select pg_temp.mutar('X29 al juntar, la cuenta sigue confirmada', 'public.per_unir(uuid,text,uuid)', $$where b.ficha_id = p_ficha and b.estado = 'confirmada'$$, 'where false', 'pg_temp.atajo()');
create function pg_temp.viejo() returns boolean language plpgsql as $f$ begin delete from _k327 where k in ('v1', 'v2', 'e_v2'); perform pg_temp.alta('OW', 'v1', 'v uno', pg_temp.hoy() - 5); perform pg_temp.alta('OW', 'v2', 'v dos', pg_temp.hoy() - 90);
  insert into _k327 (k, id) select 'e_v2', empleado_id from public.per_ficha_empleados where ficha_id = pg_temp.k('v2'); perform pg_temp.unir('OW', 'v1', 'e_v2'); return (select ingreso = pg_temp.hoy() - 90 from public.per_contratos where ficha_id = pg_temp.k('v1')); end $f$;
select pg_temp.mutar('X30 al juntar se pierde el ingreso más viejo', 'public.per_unir(uuid,text,uuid)', 'case when x.ingreso < c.ingreso and', 'case when false and', 'pg_temp.viejo()');
select pg_temp.mutar('X31 volver no pasa por el portón', 'public.per_volver(uuid,text,date)', 'perform public._per_porton(p_local, p_ficha, false);', '', $$pg_temp.volver('SA', 'ana', pg_temp.hoy() + 1)->>'error' ~ 'sin acceso al personal'$$);
select pg_temp.mutar('X32 el contrato pisa lo que otro cambió', 'public.per_contrato_guardar(uuid,text,integer,date,text,text)', 'is distinct from p_version', 'is null', $$pg_temp.contrato('OW', 'mar', pg_temp.hoy(), 'socio', 'motivo', 1)->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X33 se junta una fila de un local que no se ve', 'public.per_unir(uuid,text,uuid)', $$v_loc is null or public._per_acceso(v_loc) is distinct from 'todo'$$, 'false', $$pg_temp.unir('OW', 'luz', 'e_sin')->>'error' ~ 'no es de un local que veas'$$);
select pg_temp.mutar('X34 la lista del encargado dice lo que le falta al dueño', 'public.per_lista(text)', $$v_acc = 'todo'))$$, 'true))', $$not pg_temp.en_lista(pg_temp.lista('MA'), 'MAR')->'faltan' ? 'banco_confirmar'$$);
select pg_temp.mutar('X35 la lista muestra a quien pasó a otro local', 'public.per_lista(text)', $$v_acc = 'todo' or public._per_de_aca(f.ficha_id, p_local)$$, 'true', $$pg_temp.en_lista(pg_temp.lista('MA'), 'ANA') is null$$);
select pg_temp.mutar('X36 la tarifa pisa lo que otro cambió', 'public.per_tarifa_guardar(uuid,text,integer,numeric,numeric,date,uuid)', 'is distinct from p_version', 'is null', $$pg_temp.tarifa('OW', 'mar', 1400, null, pg_temp.hoy() + 1, null, 1)->>'detalle' = 'cambio'$$);
select pg_temp.mutar('X37 la primera tarifa puede ser de un solo puesto', 'public.per_tarifa_guardar(uuid,text,integer,numeric,numeric,date,uuid)', 'if p_puesto is not null and not exists (select 1 from public.per_tarifas', 'if false and not exists (select 1 from public.per_tarifas', $$pg_temp.tarifa('OW', 'luz', 1800, null, pg_temp.hoy() + 1, 'h_barra')->>'error' ~ 'primero cargá'$$);
select pg_temp.mutar('X38 NaN pasa como tarifa', 'public.per_tarifa_guardar(uuid,text,integer,numeric,numeric,date,uuid)', 'p_por_hora not between 0.01 and 99999999', 'p_por_hora <= 0', $$pg_temp.tarifa('OW', 'mar', 'NaN', null, pg_temp.hoy() + 1)->>'error' ~ 'revisá el monto'$$);
create function pg_temp.reac_conta() returns boolean language plpgsql as $f$ begin perform pg_temp.baja('OW', 'conta', pg_temp.hoy(), 'se fue'); update public.employees set is_active = true where id = pg_temp.k('e_conta'); return pg_temp.en_lista(pg_temp.lista('OW'), 'CONTA')->'faltan' = '["reactivada"]'; end $f$;
select pg_temp.mutar('X39 nadie avisa que la activaron en Admin', '_per_faltan(uuid,text,boolean)', '(15, ''reactivada'', act.si)', '(15, ''reactivada'', false)', 'pg_temp.reac_conta()');
create function pg_temp.sigue() returns boolean language plpgsql as $f$ begin perform pg_temp.resolver('MA', 'pd2', 'retirar'); perform pg_temp.pedir('MA', 'pd2', pg_temp.hoy(), 'se va'); return pg_temp.activa('pd2'); end $f$;
create function pg_temp.otra_vez() returns boolean language plpgsql as $f$ declare v uuid := pg_temp.pedida('pd2'); begin perform pg_temp.resolver('OW', 'pd2', 'rechazar', 'todavía no', v); return pg_temp.resolver('OW', 'pd2', 'confirmar', null, v)->>'detalle' = 'cambio'; end $f$;
select pg_temp.mutar('X40 el encargado se confirma la baja solo', 'public.per_baja_resolver(uuid,text,uuid,text,text)', $$p_que in ('confirmar', 'rechazar'))$$, 'false)', $$pg_temp.err(pg_temp.resolver('MA', 'pd2', 'confirmar')) = '42501'$$);
select pg_temp.mutar('X41 cualquiera retira el pedido', 'public.per_baja_resolver(uuid,text,uuid,text,text)', 'b.por is distinct from auth.uid()', 'false', $$pg_temp.err(pg_temp.resolver('OW', 'pd2', 'retirar')) = '42501'$$);
select pg_temp.mutar('X42 rechaza sin decir por qué', 'public.per_baja_resolver(uuid,text,uuid,text,text)', $$if p_que = 'rechazar' and (v_resp$$, $$if false and (v_resp$$, $$pg_temp.resolver('OW', 'pd2', 'rechazar')->>'detalle' = 'falta_motivo'$$);
select pg_temp.mutar('X43 resuelve un pedido que ya no está', 'public.per_baja_resolver(uuid,text,uuid,text,text)', $$and (estado = 'pedida' and p_que <> 'cerrar' or estado = 'programada' and p_que in ('retirar', 'cerrar')) for update$$, 'for update', $$pg_temp.resolver('OW', 'pd2', 'rechazar', 'motivo', pg_temp.k('viejo'), 'p327a')->>'detalle' = 'cambio' and pg_temp.otra_vez()$$);
select pg_temp.mutar('X44 pedir ya da la baja', 'public.per_baja_pedir(uuid,text,date,text)', 'insert into public.per_bajas_pedidas', 'update public.employees set is_active = false where id in (select empleado_id from public.per_ficha_empleados where ficha_id = p_ficha); insert into public.per_bajas_pedidas', 'pg_temp.sigue()');
select pg_temp.mutar('X45 el dueño no se entera del pedido', '_per_faltan(uuid,text,boolean)', $$(0, 'baja_pedida', p_todo and$$, $$(0, 'baja_pedida', false and$$, $$pg_temp.en_lista(pg_temp.lista('OW'), 'PABLO')->'faltan' ? 'baja_pedida'$$);
create function pg_temp.borde(p_mas int, p_hora time, p_q text) returns jsonb language plpgsql as $f$ declare v jsonb; d date := pg_temp.hoy() + 7; begin
  perform pg_temp.alta('OW', 'bor', 'borde', pg_temp.hoy() - 5); perform pg_temp.dar('OW', 'bor', d, 'preaviso'); perform pg_temp.reloj(d + p_mas, p_hora);
  v := jsonb_build_object('hoy', pg_temp.hoy() - d, 'vencida', pg_temp.en_lista(pg_temp.lista(p_q), 'BORDE')->'faltan' ? 'baja_vencida', 'activa', pg_temp.activa('bor')); v := v || jsonb_build_object('cierra', pg_temp.resolver(p_q, 'bor', 'cerrar')->>'error' is null);
  perform pg_temp.reloj(null, null); return v; end $f$;
create function pg_temp.hoy_activa() returns boolean language plpgsql as $f$ begin perform pg_temp.alta('OW', 'hoa', 'hoa', pg_temp.hoy() - 5); perform pg_temp.dar('OW', 'hoa', pg_temp.hoy(), 'hoy'); return pg_temp.activa('hoa'); end $f$;
create function pg_temp.confirmada_firme() returns boolean language plpgsql as $f$ begin perform pg_temp.alta('OW', 'fir', 'firme', pg_temp.hoy() - 5); perform pg_temp.pedir('MA', 'fir', pg_temp.hoy() + 9, 'preaviso'); perform pg_temp.resolver('OW', 'fir', 'confirmar');
  return pg_temp.corregir('MA', 'fir', pg_temp.hoy() + 2, 'antes')->>'error' ~ 'ya está confirmada' and pg_temp.resolver('MA', 'fir', 'retirar')->>'error' ~ 'ya está confirmada'; end $f$;
create function pg_temp.pedido_ajeno() returns boolean language plpgsql as $f$ begin update public.per_bajas_pedidas set por = pg_temp.k('MB') where id = pg_temp.pedida('pd2'); return pg_temp.corregir('MA', 'pd2', pg_temp.hoy() + 2, 'antes')->>'error' ~ 'lo corrige quien lo hizo'; end $f$;
select pg_temp.mutar('X46 el día se cuenta en UTC', '_per_hoy()', $$at time zone 'America/Costa_Rica'$$, $$at time zone 'UTC'$$, $$pg_temp.borde(0, '23:59', 'MA') @> '{"hoy": 0, "vencida": false, "activa": true, "cierra": false}'$$);
select pg_temp.mutar('X47 vence el mismo último día', '_per_faltan(uuid,text,boolean)', 'x.salida < public._per_hoy()', 'x.salida <= public._per_hoy()', $$pg_temp.borde(0, '12:00', 'OW') @> '{"vencida": false}'$$);
select pg_temp.mutar('X48 pasa la fecha y nadie se entera', '_per_faltan(uuid,text,boolean)', $$x.estado = 'programada' and x.salida <$$, $$false and x.salida <$$, $$pg_temp.borde(1, '00:00', 'MA') @> '{"vencida": true, "activa": true, "cierra": true}'$$);
select pg_temp.mutar('X49 confirmar desactiva antes del último día', '_per_confirmar_baja(uuid)', 'if b.salida < public._per_hoy() then', 'if true then', $$pg_temp.borde(0, '08:00', 'MA') @> '{"activa": true}'$$);
select pg_temp.mutar('X50 confirmar el mismo último día la saca de las propinas de esa noche', '_per_confirmar_baja(uuid)', 'if b.salida < public._per_hoy() then', 'if b.salida <= public._per_hoy() then', 'pg_temp.hoy_activa()');
select pg_temp.mutar('X51 se cierra antes de tiempo', 'public.per_baja_resolver(uuid,text,uuid,text,text)', 'if public._per_hoy() < b.salida + (case when v_todo then 0 else 1 end)', 'if false', $$pg_temp.borde(0, '12:00', 'MA') @> '{"cierra": false}'$$);
select pg_temp.mutar('X52 el encargado anula lo confirmado', 'public.per_baja_resolver(uuid,text,uuid,text,text)', $$b.estado = 'programada' and v_todo is not true$$, 'false', 'pg_temp.confirmada_firme()');
select pg_temp.mutar('X53 el encargado corrige lo confirmado', 'public.per_baja_corregir(uuid,text,uuid,date,text)', $$v_todo is not true and b.estado = 'programada'$$, 'false', 'pg_temp.confirmada_firme()');
select pg_temp.mutar('X54 un encargado corrige el pedido de otro', 'public.per_baja_corregir(uuid,text,uuid,date,text)', 'v_todo is not true and b.por is distinct from auth.uid()', 'false', 'pg_temp.pedido_ajeno()');
select pg_temp.mutar('X55 sin tope para adelante', '_per_baja_revisar(uuid,text,date,text)', 'p_salida > public._per_hoy() + 90', 'false', $$pg_temp.err(pg_temp.corregir('MA', 'pd2', pg_temp.hoy() + 91, 'lejos')) = '22023'$$);
-- lo que el encargado sabe de una baja, función por función
create function pg_temp.ajena() returns boolean language plpgsql as $f$ begin perform pg_temp.alta('OW', 'aj', 'ajeno', pg_temp.hoy() - 9); perform pg_temp.dar('OW', 'aj', pg_temp.hoy() + 5, 'SECRETO-AJ'); return pg_temp.ver('MA', 'aj')::text !~ 'SECRETO'; end $f$;
create function pg_temp.propia(p_mas int) returns boolean language plpgsql as $f$ declare v text; begin perform pg_temp.volver('OW', 'jefe', pg_temp.hoy() + 1); perform pg_temp.dar('OW', 'jefe', pg_temp.hoy() + 5, 'SECRETO-PR'); if pg_temp.pedida('jefe') is null then return null; end if; perform pg_temp.reloj(pg_temp.hoy() + p_mas, '10:00');
  v := pg_temp.ficha_propia()::text; perform pg_temp.reloj(null, null); return v !~ 'SECRETO|programada|baja_'; end $f$;
create function pg_temp.propia_toca(p_cual int) returns boolean language plpgsql as $f$ declare v jsonb; x uuid; begin perform pg_temp.volver('OW', 'jefe', pg_temp.hoy() + 1); perform pg_temp.dar('OW', 'jefe', pg_temp.hoy() + 5, 'SECRETO-PT'); x := pg_temp.pedida('jefe'); if x is null then return null; end if;
  v := case p_cual when 1 then pg_temp.pedir('MA', 'jefe', pg_temp.hoy(), 'me voy') when 2 then pg_temp.corregir('MA', 'jefe', pg_temp.hoy(), 'me voy', gen_random_uuid()) else pg_temp.resolver('MA', 'jefe', 'cerrar', null, x) end; return v->>'error' = '42501:en tu propia ficha esto lo hace otra persona'; end $f$;
select pg_temp.mutar('X56 per_ficha: el encargado lee la baja ajena entera', 'public.per_ficha(uuid,text)', $$when v_acc = 'todo' or b.por = auth.uid() then$$, 'when true then', $$pg_temp.ajena() and not pg_temp.ver('MA', 'aj')->'baja' ? 'por'$$);
select pg_temp.mutar('X57 per_ficha: lee el motivo que escribió el dueño', 'public.per_ficha(uuid,text)', $$case when v_acc = 'todo' or b.motivo_por = auth.uid() then b.motivo end$$, 'b.motivo', $$pg_temp.ver('MA', 'cor')::text !~ 'SECRETO'$$);
select pg_temp.mutar('X58 per_ficha: ve la suya', 'public.per_ficha(uuid,text)', $$or (v_acc <> 'todo' and v_mia) then null$$, 'then null', 'pg_temp.propia(0)');
select pg_temp.mutar('X59 per_lista: ve la suya', 'public.per_lista(text)', $$and (v_acc = 'todo' or not public._per_es_mia(f.ficha_id))$$, '', 'pg_temp.propia(0)');
select pg_temp.mutar('X60 lo que falta le cuenta que la suya venció', '_per_faltan(uuid,text,boolean)', '(p_todo or not public._per_es_mia(f.id)) and', '', 'pg_temp.propia(6)');
select pg_temp.mutar('X61 per_baja_pedir: se entera al pedir la suya', 'public.per_baja_pedir(uuid,text,date,text)', $$perform public._per_sobre_si('pedir', p_ficha);$$, '', 'pg_temp.propia_toca(1)');
select pg_temp.mutar('X62 per_baja_corregir: se entera al corregir la suya', 'public.per_baja_corregir(uuid,text,uuid,date,text)', $$perform public._per_sobre_si('corregir', p_ficha);$$, '', 'pg_temp.propia_toca(2)');
select pg_temp.mutar('X63 per_baja_resolver: se entera, o cierra la suya', 'public.per_baja_resolver(uuid,text,uuid,text,text)', 'perform public._per_sobre_si(p_que, p_ficha, null, p_pedido);', '', 'pg_temp.propia_toca(3)');
create function pg_temp.corregida() returns boolean language plpgsql as $f$ begin perform pg_temp.alta('OW', 'co2', 'co dos', pg_temp.hoy() - 9); perform pg_temp.pedir('MA', 'co2', pg_temp.hoy() + 5, 'mío'); perform pg_temp.corregir('OW', 'co2', pg_temp.hoy() + 6, 'SECRETO-CO'); return pg_temp.ver('MA', 'co2')::text !~ 'SECRETO'; end $f$;
select pg_temp.mutar('X64 per_baja_corregir: el motivo del dueño queda como del encargado', 'public.per_baja_corregir(uuid,text,uuid,date,text)', 'else auth.uid() end, b.por)', 'else b.motivo_por end, b.por)', 'pg_temp.corregida()');
create function pg_temp.dos_locales() returns boolean language plpgsql as $f$ declare v boolean; begin insert into public.per_contratos (ficha_id, location_id, ingreso) values (pg_temp.k('cor'), 'p327b', pg_temp.hoy() - 9);
  v := pg_temp.en_lista(pg_temp.lista('MB', 'p327b'), 'CORIN')->'baja' = 'null'; return v and pg_temp.err(pg_temp.pedir_en('OW', 'cor', 'p327b', pg_temp.hoy() + 30, 'deja el otro')) is null; end $f$;
select pg_temp.mutar('X65 per_lista: la baja de un local sale en el otro', 'public.per_lista(text)', 'where b.ficha_id = f.ficha_id and b.location_id = p_local and', 'where b.ficha_id = f.ficha_id and', 'pg_temp.dos_locales()');
select pg_temp.mutar('X66 una sola por persona frena al otro local', '_per_baja_hay(uuid,text)', 'and location_id = p_local', '', 'pg_temp.dos_locales()');
create function pg_temp.entra() returns boolean language plpgsql as $f$ begin delete from public.per_contratos where ficha_id = pg_temp.k('ent') and location_id = 'p327b'; return pg_temp.ver('OW', 'ent')->>'acceso_app' = 'si'; end $f$;
select pg_temp.mutar('X67 no avisa que todavía puede entrar', '_per_acceso_app(uuid)', $$when bool_or(p.is_active) then 'si'$$, $$when false then 'si'$$, $$pg_temp.entra()$$);
select pg_temp.mutar('X68 avisa aunque trabaje en otro local', '_per_acceso_app(uuid)', 'when exists (select 1 from public.per_contratos c where c.ficha_id = p_ficha and c.salida is null) then null', '', $$pg_temp.ver('OW', 'ent')->'acceso_app' = 'null'$$);
select pg_temp.mutar('X76 sin cuenta vinculada dice que no entra', '_per_acceso_app(uuid)', $$when count(p.id) > 0 then 'no' else 'no_se'$$, $$else 'no'$$, $$pg_temp.ver('OW', 'otr')->>'acceso_app' = 'no_se'$$);
select pg_temp.mutar('X77 per_lista: el encargado se entera del acceso', 'public.per_lista(text)', $$case when v_acc = 'todo' and c.salida is not null$$, 'case when c.salida is not null', $$pg_temp.en_lista(pg_temp.lista('MA'), 'OTRO')->'acceso_app' = 'null'$$);
select pg_temp.mutar('X69 el ingreso pasa el último día de la baja', 'public.per_contrato_guardar(uuid,text,integer,date,text,text)', 'b.salida < p_ingreso', 'false', $$pg_temp.err(pg_temp.contrato('OW', 'cor', pg_temp.hoy() + 8, null, 'motivo')) = '22023'$$);
create function pg_temp.la_mia() returns void language plpgsql as $f$ begin perform pg_temp.dar('CO', 'due', pg_temp.hoy() + 9, 'pendiente'); end $f$;
create function pg_temp.mia_firme(p_que text) returns boolean language plpgsql as $f$ declare v jsonb; begin perform pg_temp.la_mia(); if pg_temp.pedida('due') is null then return null; end if;
  v := case p_que when 'corregir' then pg_temp.corregir('OW', 'due', pg_temp.hoy() + 40, 'me quedo') else pg_temp.resolver('OW', 'due', p_que, 'motivo') end; return v->>'error' ~ 'lo hace otra persona'; end $f$;
create function pg_temp.mia_pedida(p_que text) returns boolean language plpgsql as $f$ begin perform pg_temp.pedir('OW', 'due', pg_temp.hoy() + 40, 'me voy'); if pg_temp.pedida('due') is null then return null; end if;
  if p_que = 'retirar' then perform pg_temp.corregir('CO', 'due', pg_temp.hoy() + 5, 'antes'); end if; return pg_temp.resolver('OW', 'due', p_que, 'motivo')->>'error' ~ 'lo hace otra persona'; end $f$;
create function pg_temp.mia_vuelve(p_q text, p_f text) returns boolean language plpgsql as $f$ declare v text; begin if p_f = 'due' then perform pg_temp.baja('CO', 'due', pg_temp.hoy(), 'se fue'); end if; v := pg_temp.vuelve(p_q, p_f); return not pg_temp.activa(p_f) and v ~ 'lo hace otra persona'; end $f$;
select pg_temp.mutar('X70 per_volver: el encargado se reactiva solo', 'public.per_volver(uuid,text,date)', $$perform public._per_sobre_si('volver', p_ficha);$$, '', $$pg_temp.mia_vuelve('MA', 'jefe')$$);
select pg_temp.mutar('X71 per_volver: el dueño también', 'public.per_volver(uuid,text,date)', $$perform public._per_sobre_si('volver', p_ficha);$$, $x$if public._per_acceso(p_local) <> 'todo' then perform public._per_sobre_si('volver', p_ficha); end if;$x$, $$pg_temp.mia_vuelve('OW', 'due')$$);
select pg_temp.mutar('X72 per_volver: primero mira el estado y lo cuenta', 'public.per_volver(uuid,text,date)', $$perform public._per_sobre_si('volver', p_ficha);$$, $x$if not exists (select 1 from public.per_contratos where ficha_id = p_ficha and location_id = p_local and salida is null) then perform public._per_sobre_si('volver', p_ficha); end if;$x$, $$pg_temp.vuelve('OW', 'due') ~ 'lo hace otra persona'$$);
create function pg_temp.regla() returns text language sql as $f$ select '_per_sobre_si(text,uuid,uuid,uuid)' $f$;
select pg_temp.mutar('X73 la regla: retira la que ya tocó otro', pg_temp.regla(), $$and b.estado = 'pedida' and b.por$$, 'and b.por', $$pg_temp.mia_pedida('retirar')$$);
select pg_temp.mutar('X74 la regla: retira la que pidió otro', pg_temp.regla(), 'and b.por = auth.uid()', '', $$pg_temp.pide_otro('retirar') ~ 'lo hace otra persona'$$);
select pg_temp.mutar('X75 la regla: confirma la que pidió él', pg_temp.regla(), $$if p_que = 'pedir' and$$, $$if p_que in ('pedir', 'confirmar') and$$, $$pg_temp.mia_pedida('confirmar')$$);
select pg_temp.mutar('X81 la regla: el encargado pide la suya y se entera', pg_temp.regla(), $$and (select public.get_my_role())::text in ('owner', 'contador')$$, '', 'pg_temp.propia_toca(1)');
select pg_temp.mutar('X82 per_baja_resolver sin la regla: anula la suya', 'public.per_baja_resolver(uuid,text,uuid,text,text)', 'perform public._per_sobre_si(p_que, p_ficha, null, p_pedido);', '', $$pg_temp.mia_firme('retirar')$$);
select pg_temp.mutar('X83 per_baja_corregir sin la regla: se corre la fecha', 'public.per_baja_corregir(uuid,text,uuid,date,text)', $$perform public._per_sobre_si('corregir', p_ficha);$$, '', $$pg_temp.mia_firme('corregir')$$);
select pg_temp.mutar('X84 per_baja sin la regla: se la da directo, y después es suya', 'public.per_baja(uuid,text,date,text)', $$perform public._per_sobre_si('dar', p_ficha);$$, '', $$pg_temp.dar('OW', 'due', pg_temp.hoy() + 90, 'me voy')->>'error' ~ 'lo hace otra persona'$$);
create function pg_temp.junta(p_f text, p_e text) returns boolean language sql as $f$ select pg_temp.unir('CO', p_f, p_e)->>'error' ~ 'lo hace otra persona' $f$;
create function pg_temp.abre_otra() returns boolean language plpgsql as $f$ begin insert into public.employees (id, full_name, role, location_id, profile_id) values (pg_temp.k('e_con5'), 'CONTADORA CINCO', 'manager', 'p327a', pg_temp.k('CO')); return pg_temp.alta('CO', 'con5', null, pg_temp.hoy(), format(', %L', pg_temp.k('e_con5')))->>'error' ~ 'lo hace otra persona'; end $f$;
select pg_temp.mutar('X85 la fila sin vincular de mi ficha no cuenta como mía', '_per_fila_es_mia(uuid)', 'or exists (select 1 from public.per_ficha_empleados x where x.empleado_id = p_empleado and public._per_es_mia(x.ficha_id))', '', $$pg_temp.junta('gho', 'e_suelta')$$);
select pg_temp.mutar('X78 per_unir: suma una activa a su ficha', 'public.per_unir(uuid,text,uuid)', $$perform public._per_sobre_si('juntar', p_ficha, p_empleado);$$, $$perform public._per_sobre_si('juntar', null, p_empleado);$$, $$pg_temp.junta('con', 'e_gho')$$);
select pg_temp.mutar('X79 per_unir: se suma a una activa', 'public.per_unir(uuid,text,uuid)', $$perform public._per_sobre_si('juntar', p_ficha, p_empleado);$$, $$perform public._per_sobre_si('juntar', p_ficha);$$, $$pg_temp.junta('gho', 'e_con')$$);
select pg_temp.mutar('X80 per_alta: se abre otra ficha', 'public.per_alta(text,uuid,text,text,date,uuid,text,text,numeric,numeric,boolean)', $$perform public._per_sobre_si('abrir', null, p_empleado);$$, '', 'pg_temp.abre_otra()');
insert into _r327 (caso, ok) select 'MUT ' || mut || ' → cae', cae from _m327;

-- ── vuelta atrás ──
create function pg_temp.freno() returns text language plpgsql as $f$ begin
  execute $g$ -- @@327F@@
$g$; return 'siguió'; exception when others then return sqlerrm; end $f$;
select pg_temp.r('W01 con datos la vuelta atrás se para sin tocar nada, y dice qué hay', pg_temp.freno() ~ 'hay datos cargados \(per_fichas=\d+' and pg_temp.freno() ~ ' per_bajas_pedidas=[1-9]' and to_regclass('public.per_fichas') is not null, pg_temp.freno());
set local satori.r327_borrar = 'si';
-- @@327R@@
select pg_temp.r('W02 no queda ninguna tabla ni función, ni distinta (cuerpo y permisos)', not exists (
  (select f, h, acl from _antes327 except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace except select f, h, acl from _antes327))
  and not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and (relname like 'per\_%' or relname like 'salarios\_minimos%')));

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 700) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r327;
  if v_mal is null then raise exception '327-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'327-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
