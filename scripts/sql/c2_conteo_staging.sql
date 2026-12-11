-- C2 · conteo de Barra y Cocina (pantallas sobre la mig 244): batería de STAGING con los usuarios de prueba por rol
-- (JWT simulado con su `sub`, regla 4). Una transacción que termina SIEMPRE en error a propósito (ROLLBACK): el
-- resultado sale en el texto del error («C2 RESULTADO …»). Nunca prod. Ref esperado: staging (ledger con la 244).
--
-- Qué prueba (lo que la pantalla da por hecho de la base):
--   c1  el aparato sin sesión: ninguna clave de stock, costo ni proveedor en TODA la respuesta del catálogo
--   c2  dos envíos con el mismo id = un solo envío (el segundo vuelve «repetido»)
--   c3  una línea vacía (sin cantidad) se rechaza: vacío no es cero
--   c4  el jefe de Barra configura Barra y NO Cocina (42501); el barman sin marca tampoco Barra
--   c5  un producto que ya no está en el lugar → «no está en este lugar» (la pantalla actualiza la lista y reenvía)
--   c6  contar con sesión: salonero sí; proveedor no (42501)
--   c7  la fecha la pone la base (lunes / día 1 desde la hora del envío) y un «completo» con faltantes queda «parcial»
--   c8  Aparatos y Áreas: el jefe de Barra no genera códigos ni habilita áreas; el contador lee lugares pero no crea
--   c9  revocar corta al aparato al instante
-- Datos: productos y lugares ficticios creados DENTRO de la transacción; «hoy» se fija reemplazando _inv_hoy_cr()
-- dentro de la transacción (como la batería de la 244).
begin;
create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _k (k text primary key, id uuid, txt text) on commit drop;
grant all on _r, _k to anon, authenticated;
grant usage on sequence _r_n_seq to anon, authenticated;
create function pg_temp.r(c text, ok boolean, d text default null) returns void language sql as $f$ insert into _r (caso, ok, detalle) values (c, coalesce(ok, false), d) $f$;
create function pg_temp.k(c text) returns uuid language sql stable as $f$ select id from _k where k = c $f$;
create function pg_temp.t(c text) returns text language sql stable as $f$ select txt from _k where k = c $f$;

insert into _k (k, id) select x.k, u.id from (values ('OW', 'owner'), ('MA', 'manager'), ('JB', 'barman'), ('JC', 'cocina'),
  ('SA', 'salonero'), ('PR', 'proveedor'), ('CO', 'contador'), ('BB', 'barback')) x(k, rol)
  join auth.users u on u.email = 'prueba-' || x.rol || '@staging-satori.test';
-- locales estrictos (D-G28-3): los usuarios de prueba no tienen local; se les da santa-teresa SOLO en esta transacción
insert into public.profile_locations (profile_id, location_id)
select id, 'santa-teresa' from _k where k in ('MA', 'JB', 'JC', 'SA', 'PR', 'BB') on conflict do nothing;

create or replace function public._inv_hoy_cr() returns date language sql stable set search_path = public, pg_temp
as $f$ select '2026-12-07'::date $f$;

-- ejecuta una expresión como un usuario (o anon si uid es null) y devuelve jsonb {ok, v} o {ok:false, code, msg}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare v jsonb; c text; m text;
begin
  if p_uid is null then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); set local role authenticated;
  end if;
  begin
    execute 'select to_jsonb(' || p_sql || ')' into v;
    reset role; perform set_config('request.jwt.claims', '', true);
    return jsonb_build_object('ok', true, 'v', v);
  exception when others then
    get stacked diagnostics c = returned_sqlstate, m = message_text;
    reset role; perform set_config('request.jwt.claims', '', true);
    return jsonb_build_object('ok', false, 'code', c, 'msg', m);
  end;
end $f$;
create function pg_temp.g(c text, v jsonb) returns jsonb language sql as $f$ insert into _k (k, txt) values (c, v::text) returning txt::jsonb $f$;
create function pg_temp.j(c text) returns jsonb language sql stable as $f$ select txt::jsonb from _k where k = c $f$;
-- todas las claves de un jsonb, a cualquier profundidad
create function pg_temp.claves(p jsonb) returns setof text language sql immutable as $f$
  with recursive x(v) as (select p union all
    select c.value from x cross join lateral (
      select e.value from jsonb_each(case when jsonb_typeof(x.v) = 'object' then x.v else '{}'::jsonb end) e
      union all select a.value from jsonb_array_elements(case when jsonb_typeof(x.v) = 'array' then x.v else '[]'::jsonb end) a) c)
  select distinct k from x, jsonb_object_keys(case when jsonb_typeof(x.v) = 'object' then x.v else '{}'::jsonb end) k $f$;

-- productos ficticios (como postgres: la carga no es de la pantalla)
insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, activo, inventariable, costo_manual, creado_por, creado_rol)
select x.id::uuid, 'santa-teresa', x.n, x.u, x.a, 'alimentos', x.c, true, true, x.costo, pg_temp.k('OW'), 'owner'
  from (values ('00000000-0000-4000-8c20-000000000001', 'Ron ficticio C2', 'botella', 'barra', 'licores', 4500),
               ('00000000-0000-4000-8c20-000000000002', 'Gin ficticio C2', 'botella', 'barra', 'licores', 6100),
               ('00000000-0000-4000-8c20-000000000003', 'Harina ficticia C2', 'paquete', 'cocina', 'alimentos', 900)) x(id, n, u, a, c, costo);

select pg_temp.g('a1', pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''santa-teresa'', ''barra'', ''2026-12-01'')'));
select pg_temp.g('a2', pg_temp.como(pg_temp.k('OW'), 'public.inv_conteo_area_configurar(''santa-teresa'', ''cocina'', ''2026-12-01'')'));
select pg_temp.g('j1', pg_temp.como(pg_temp.k('OW'), format('public.inv_jefe_area_marcar(%L::uuid, ''santa-teresa'', ''barra'', true)',
  (select e.id from public.employees e where e.profile_id = pg_temp.k('JB') and e.is_active limit 1))));
select pg_temp.r('prep: owner habilita áreas y marca jefe de Barra', (pg_temp.j('a1')->>'ok')::bool and (pg_temp.j('a2')->>'ok')::bool and (pg_temp.j('j1')->>'ok')::bool,
  concat(pg_temp.j('a1'), pg_temp.j('j1')));

-- c4 · jefe de Barra: Barra sí, Cocina no; barback sin marca: Barra no
select pg_temp.g('l1', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''santa-teresa'', ''barra'', null, ''Estante ficticio'', 1)'));
select pg_temp.g('l2', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugar_guardar(''santa-teresa'', ''cocina'', null, ''Cámara ficticia'', 1)'));
select pg_temp.g('l3', pg_temp.como(pg_temp.k('JB'), 'public.inv_lugares(''santa-teresa'', ''cocina'')'));
select pg_temp.g('l4', pg_temp.como(pg_temp.k('BB'), 'public.inv_lugar_guardar(''santa-teresa'', ''barra'', null, ''Otro'', 2)'));
select pg_temp.r('c4 jefe de Barra crea lugar en Barra', (pg_temp.j('l1')->>'ok')::bool, pg_temp.t('l1'));
select pg_temp.r('c4 jefe de Barra NO crea lugar en Cocina (42501)', pg_temp.j('l2')->>'code' = '42501', pg_temp.t('l2'));
select pg_temp.r('c4 jefe de Barra NO lee la config de Cocina (42501)', pg_temp.j('l3')->>'code' = '42501', pg_temp.t('l3'));
select pg_temp.r('c4 barback sin marca NO configura Barra (42501)', pg_temp.j('l4')->>'code' = '42501', pg_temp.t('l4'));
insert into _k (k, id) values ('L1', (pg_temp.j('l1')->>'v')::uuid);
select pg_temp.g('p1', pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L::uuid, array[''00000000-0000-4000-8c20-000000000002'', ''00000000-0000-4000-8c20-000000000001'']::uuid[])', pg_temp.k('L1'))));
select pg_temp.r('c4 jefe de Barra fija productos y orden de su lugar', (pg_temp.j('p1')->>'ok')::bool, pg_temp.t('p1'));
select pg_temp.g('l5', pg_temp.como(pg_temp.k('MA'), 'public.inv_lugar_guardar(''santa-teresa'', ''cocina'', null, ''Cámara ficticia'', 1)'));
select pg_temp.r('c4 manager del local crea lugar en Cocina', (pg_temp.j('l5')->>'ok')::bool, pg_temp.t('l5'));

-- c8 · Aparatos y Áreas solo owner/manager; contador lee pero no crea
select pg_temp.g('x1', pg_temp.como(pg_temp.k('JB'), 'public.inv_aparato_codigo(''santa-teresa'', array[''barra''], ''Tablet'')'));
select pg_temp.g('x2', pg_temp.como(pg_temp.k('JB'), 'public.inv_conteo_area_configurar(''santa-teresa'', ''barra'', ''2026-12-01'')'));
select pg_temp.g('x3', pg_temp.como(pg_temp.k('CO'), 'public.inv_lugares(''santa-teresa'', ''barra'')'));
select pg_temp.g('x4', pg_temp.como(pg_temp.k('CO'), 'public.inv_lugar_guardar(''santa-teresa'', ''barra'', null, ''X'', 9)'));
select pg_temp.r('c8 jefe de Barra NO genera código de aparato', pg_temp.j('x1')->>'code' = '42501', pg_temp.t('x1'));
select pg_temp.r('c8 jefe de Barra NO habilita áreas', pg_temp.j('x2')->>'code' = '42501', pg_temp.t('x2'));
select pg_temp.r('c8 contador lee lugares', (pg_temp.j('x3')->>'ok')::bool, pg_temp.t('x3'));
select pg_temp.r('c8 contador NO crea lugares', pg_temp.j('x4')->>'code' = '42501', pg_temp.t('x4'));

-- aparato: código (manager) → activar (anon)
select pg_temp.g('cod', pg_temp.como(pg_temp.k('MA'), 'public.inv_aparato_codigo(''santa-teresa'', array[''barra'', ''cocina''], ''Tablet ficticia'')'));
select pg_temp.g('act', pg_temp.como(null, format('public.inv_aparato_activar(%L)', pg_temp.j('cod')->'v'->>'codigo')));
insert into _k (k, txt) values ('CRED', pg_temp.j('act')->'v'->>'credencial');
select pg_temp.r('prep: manager genera código y el aparato se habilita sin sesión', (pg_temp.j('act')->'v'->>'ok')::bool, pg_temp.j('act')->'v'->>'motivo');

-- c1 · catálogo del aparato: ninguna clave de stock, costo ni proveedor (en TODA la respuesta)
select pg_temp.g('cat', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('CRED'))));
select pg_temp.r('c1 catálogo del aparato sin stock, costo ni proveedor',
  (pg_temp.j('cat')->>'ok')::bool and not exists (select 1 from pg_temp.claves(pg_temp.j('cat')->'v') k where k ~* 'stock|costo|proveedor|precio|cuenta'),
  (select string_agg(k, ',' order by k) from pg_temp.claves(pg_temp.j('cat')->'v') k));
select pg_temp.r('c1 el catálogo trae los productos en el orden de la estantería',
  (select string_agg(p->>'nombre', '|' order by (p->>'orden')::int) from jsonb_array_elements(pg_temp.j('cat')->'v'->'lugares'->0->'productos') p)
   = 'Gin ficticio C2|Ron ficticio C2', pg_temp.t('cat'));
select pg_temp.r('c1 «la vez pasada» sin historia no revela nada',
  (pg_temp.como(null, format('public.inv_aparato_vez_pasada(%L, %L::uuid, ''00000000-0000-4000-8c20-000000000001''::uuid, 99)', pg_temp.t('CRED'), pg_temp.k('L1')))->'v') = '{"fuera": false}'::jsonb);

-- c2 · dos envíos con el mismo id = uno
insert into _k (k, txt) values ('ENV', jsonb_build_object('id', '00000000-0000-4000-8c20-0000000000e1', 'lugar_id', pg_temp.k('L1'),
  'empleado_id', (select e.id from public.employees e where e.profile_id = pg_temp.k('SA') and e.is_active limit 1),
  'tipo', 'completo', 'enviado_en', '2026-12-07T14:00:00Z',
  'lineas', jsonb_build_array(jsonb_build_object('producto_id', '00000000-0000-4000-8c20-000000000001', 'cantidad', 3.5, 'cerradas', 3, 'fraccion', 0.5),
                              jsonb_build_object('producto_id', '00000000-0000-4000-8c20-000000000002', 'cantidad', 0)))::text);
select pg_temp.g('e1', pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.t('CRED'), pg_temp.t('ENV'))));
select pg_temp.g('e2', pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.t('CRED'), pg_temp.t('ENV'))));
select pg_temp.r('c2 primer envío entra completo', pg_temp.j('e1')->'v'->>'tipo' = 'completo' and pg_temp.j('e1')->'v'->>'repetido' = 'false', pg_temp.t('e1'));
select pg_temp.r('c2 el reenvío vuelve «repetido» y hay UN solo envío',
  pg_temp.j('e2')->'v'->>'repetido' = 'true'
  and (select count(*) from public.inv_conteo_envios where id = '00000000-0000-4000-8c20-0000000000e1') = 1
  and (select count(*) from public.inv_conteo_lineas where envio_id = '00000000-0000-4000-8c20-0000000000e1') = 2, pg_temp.t('e2'));
select pg_temp.r('c7 la fecha la pone la base: lunes 7-dic', pg_temp.j('e1')->'v'->>'fecha_conteo' = '2026-12-07', pg_temp.t('e1'));

-- c3 · vacío no es cero
select pg_temp.g('v1', pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.t('CRED'),
  jsonb_set(jsonb_set(pg_temp.t('ENV')::jsonb, '{id}', '"00000000-0000-4000-8c20-0000000000e2"'), '{lineas}',
    '[{"producto_id": "00000000-0000-4000-8c20-000000000001", "cantidad": null}]'))));
select pg_temp.r('c3 una línea vacía se rechaza (22023)', pg_temp.j('v1')->>'code' = '22023' and pg_temp.j('v1')->>'msg' ~ 'vacío no es cero', pg_temp.t('v1'));

-- c7 · «completo» con un producto sin número → queda «parcial»
select pg_temp.g('f1', pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.t('CRED'),
  jsonb_set(jsonb_set(pg_temp.t('ENV')::jsonb, '{id}', '"00000000-0000-4000-8c20-0000000000e3"'), '{lineas}',
    '[{"producto_id": "00000000-0000-4000-8c20-000000000001", "cantidad": 2}]'))));
select pg_temp.r('c7 completo con faltantes queda parcial', pg_temp.j('f1')->'v'->>'tipo' = 'parcial', pg_temp.t('f1'));

-- c5 · producto que ya no está en el lugar
select pg_temp.g('s1', pg_temp.como(pg_temp.k('JB'), format('public.inv_lugar_productos(%L::uuid, array[''00000000-0000-4000-8c20-000000000002'']::uuid[])', pg_temp.k('L1'))));
select pg_temp.g('s2', pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.t('CRED'),
  jsonb_set(pg_temp.t('ENV')::jsonb, '{id}', '"00000000-0000-4000-8c20-0000000000e4"'))));
select pg_temp.r('c5 «un producto no está en este lugar» (22023) y no guarda nada',
  pg_temp.j('s2')->>'code' = '22023' and pg_temp.j('s2')->>'msg' ~ 'no está en este lugar'
  and not exists (select 1 from public.inv_conteo_envios where id = '00000000-0000-4000-8c20-0000000000e4'), pg_temp.t('s2'));
select pg_temp.g('s3', pg_temp.como(null, format('public.inv_aparato_enviar(%L, %L::jsonb)', pg_temp.t('CRED'),
  jsonb_set(jsonb_set(pg_temp.t('ENV')::jsonb, '{id}', '"00000000-0000-4000-8c20-0000000000e4"'), '{lineas}',
    '[{"producto_id": "00000000-0000-4000-8c20-000000000002", "cantidad": 0}]'))));
select pg_temp.r('c5 reenviado con la lista nueva y el MISMO id, entra', (pg_temp.j('s3')->>'ok')::bool and pg_temp.j('s3')->'v'->>'tipo' = 'completo', pg_temp.t('s3'));

-- c6 · contar con sesión
select pg_temp.g('k1', pg_temp.como(pg_temp.k('SA'), 'public.inv_conteo_catalogo(''santa-teresa'', ''barra'')'));
select pg_temp.g('k2', pg_temp.como(pg_temp.k('PR'), 'public.inv_conteo_catalogo(''santa-teresa'', ''barra'')'));
select pg_temp.r('c6 salonero ve la lista para contar, sin stock ni costo',
  (pg_temp.j('k1')->>'ok')::bool and not exists (select 1 from pg_temp.claves(pg_temp.j('k1')->'v') k where k ~* 'stock|costo|proveedor|precio'), pg_temp.t('k1'));
select pg_temp.r('c6 proveedor no cuenta (42501)', pg_temp.j('k2')->>'code' = '42501', pg_temp.t('k2'));
select pg_temp.g('k3', pg_temp.como(pg_temp.k('SA'), format('public.inv_conteo_enviar(''santa-teresa'', %L::jsonb)',
  jsonb_set(jsonb_set(pg_temp.t('ENV')::jsonb, '{id}', '"00000000-0000-4000-8c20-0000000000e5"'), '{lineas}',
    '[{"producto_id": "00000000-0000-4000-8c20-000000000002", "cantidad": 4}]'))));
select pg_temp.r('c6 salonero envía con sesión (queda la sesión y el nombre)',
  (pg_temp.j('k3')->>'ok')::bool and exists (select 1 from public.inv_conteo_envios where id = '00000000-0000-4000-8c20-0000000000e5' and perfil_id = pg_temp.k('SA') and dispositivo_id is null), pg_temp.t('k3'));

-- c9 · revocar
select pg_temp.g('ap', pg_temp.como(pg_temp.k('MA'), 'public.inv_aparatos(''santa-teresa'')'));
select pg_temp.g('rv', pg_temp.como(pg_temp.k('MA'), format('(public.inv_aparato_revocar(%L::uuid))::text',
  (select d->>'id' from jsonb_array_elements(pg_temp.j('ap')->'v') d where d->>'nombre' = 'Tablet ficticia' limit 1))));
select pg_temp.g('rc', pg_temp.como(null, format('public.inv_aparato_catalogo(%L, ''barra'')', pg_temp.t('CRED'))));
select pg_temp.r('c9 la lista de aparatos no trae la huella', (pg_temp.j('ap')->>'ok')::bool and not exists (select 1 from pg_temp.claves(pg_temp.j('ap')->'v') k where k ~* 'huella|credencial'), pg_temp.t('ap'));
select pg_temp.r('c9 aparato revocado: 42501 al instante', pg_temp.j('rc')->>'code' = '42501', pg_temp.t('rc'));

do $fin$ begin
  raise exception 'C2 RESULTADO %', (select json_build_object('total', count(*), 'fallan', count(*) filter (where not ok),
    'casos', json_agg(json_build_object('n', n, 'caso', caso, 'ok', ok, 'det', case when ok then null else left(detalle, 300) end) order by n)) from _r);
end $fin$;
rollback;
