-- 245_pruebas · Proveedores PR 1: identidad (columnas, caché, proveedor_buscar, proveedor_alta, D-3 y aviso de cuenta).
-- Staging (o Postgres local) en UNA transacción descartada: aplica la 245, corre la batería por rol, aplica el rollback,
-- comprueba que vuelve todo y termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/245_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la 245
-- a propósito y cada mutación tiene que hacer caer sus casos, R41).
--
-- MARCADORES que llena el runner: «-- @@245@@» → cuerpo de supabase/migrations/245_proveedor_identidad.sql sin
-- begin/commit (con --mutar, con el arreglo roto); «-- @@245R@@» → cuerpo de scripts/sql/245_rollback.sql sin begin/commit.
--
-- Todo ficticio: cédulas 3109245xxx, receptor 3101999245, nombres «Zzp245 …». Usuarios ficticios (JWT simulado):
--   OW owner (el primero activo de la base) · CO contador · MA manager · CA cajero.
begin;

-- Lo de antes (para comprobar que el relleno no cambia nombre, cédula, estado ni updated_at, y que Caja no se toca)
create temp table _antes245 on commit drop as
  select s.id, s.name, s.cedula, s.is_active, s.updated_at from public.suppliers s;
create temp table _caja245 on commit drop as
  select count(*) as n, md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')) as huella from public.cash_movements m;
create temp table _bit245 on commit drop as select count(*) as n from public.suppliers_bitacora;

-- @@245@@   (aquí va el cuerpo de la 245 sin begin/commit)

create temp table _r245 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r245 to anon, authenticated;
grant usage on sequence _r245_n_seq to anon, authenticated;

insert into _r245 (caso, ok, detalle)
select '00 relleno: nombre, cédula, estado y updated_at idénticos; si = con cédula, sin_definir = sin cédula; sin filas de bitácora',
       not exists (select 1 from _antes245 a join public.suppliers s using (id)
                    where (a.name, a.cedula, a.is_active, a.updated_at) is distinct from (s.name, s.cedula, s.is_active, s.updated_at))
       and (select count(*) from public.suppliers) = (select count(*) from _antes245)
       and not exists (select 1 from public.suppliers s where (s.cedula is not null) <> (s.emite_fe = 'si'))
       and (select count(*) from public.suppliers_bitacora) = (select n from _bit245),
       (select count(*) filter (where emite_fe = 'si') || ' si · ' || count(*) filter (where emite_fe = 'sin_definir') || ' sin_definir'
          from public.suppliers);

create temp table _u245 (k text primary key, id uuid) on commit drop;
grant select on _u245 to anon, authenticated;
insert into _u245 values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8245-0000000000c0'), ('MA', '00000000-0000-4000-8245-0000000000a1'),
  ('CA', '00000000-0000-4000-8245-0000000000ca');
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u245 where k = p_k $f$;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _u245 where k <> 'OW';
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('CA', 'cajero')) x(k, rol)
 where p.id = pg_temp.u(x.k);
select set_config('request.jwt.claims', '', true);

-- como X (null = anon): una expresión → jsonb; un error vuelve como {"error": "<sqlstate>:<mensaje>"}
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
-- como X: una sentencia (update/insert/delete) → {"filas": n} o {"error": …}
create function pg_temp.hace(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare n bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p_k), 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute p_sql;
  get diagnostics n = row_count;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('filas', n);
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.alta(p_k text, p_args text) returns jsonb language sql as $f$
  select pg_temp.como(pg_temp.u(p_k), 'public.proveedor_alta(' || p_args || ')')
$f$;
create function pg_temp.err(j jsonb, p_txt text) returns boolean language sql immutable as $f$
  select coalesce(j ->> 'error', '') like '%' || p_txt || '%'
$f$;

-- Datos ficticios: un receptor (nuestra sociedad), FE de dos emisores y una FE emitida por el receptor, una foto con FE
-- enlazada que la IA leyó mal, y una fila de la caché de Hacienda.
insert into public.fe_receptores (cedula, location_id) values ('3101999245', 'santa-teresa');
insert into public.fe_comprobantes (location_id, clave, tipo, fecha_emision, emisor_cedula, emisor_tipo_id, emisor_nombre,
                                    emisor_nombre_comercial, receptor_cedula, moneda, xml_path, xml_sha256, estado_parseo, fuente)
select 'santa-teresa', lpad(x.k::text, 50, '9'), 'factura', now() - (x.k || ' days')::interval, x.ced, '02', x.nom, x.com,
       '3101999245', 'CRC', 'p245/' || x.k || '.xml', md5('p245' || x.k) || md5('x' || x.k), 'ok', 'p245'
  from (values (245001, '3109245001', 'Zzp245 Frutas Ficticias Sociedad Anonima', 'Zzp245 Frutas del Valle'),
               (245002, '3109245001', 'Zzp245 Frutas Ficticias Sociedad Anonima', 'Zzp245 Frutas del Valle'),
               (245003, '3109245002', 'Zzp245 Carnes Ficticias Limitada', null),
               (245004, '3101999245', 'Zzp245 Nuestra Sociedad Ficticia', 'Zzp245 Nuestra Marca'),
               (245005, '3109245004', 'Zzp245 Mariscos Ficticios Limitada', null)) x(k, ced, nom, com);
insert into public.documents (id, image_path, clave_fe, tipo, raw_json, estado) values
  ('00000000-0000-4000-8245-00000000d001', 'p245/foto1.jpg', lpad('245003', 50, '9'), 'factura',
   '{"proveedor_cedula": "3109245092"}', 'nuevo'),
  ('00000000-0000-4000-8245-00000000d002', 'p245/foto2.jpg', null, 'factura', '{"proveedor_cedula": "3101999245"}', 'nuevo');
insert into public.hacienda_contribuyentes (cedula, resultado, nombre, tipo_identificacion, regimen, situacion)
values ('3109245003', 'ok', 'Zzp245 Hacienda Ficticia Limitada', '02', 'Régimen ficticio', 'Inscrito');

create temp table _x245 (k text primary key, j jsonb) on commit drop;
grant select on _x245 to anon, authenticated;

-- ── 1. Alta sin identidad: falla para los cuatro roles ───────────────────────────────────────────────────────
insert into _r245 (caso, ok, detalle)
select '01 alta sin identidad (sin emite_fe · «si» sin cédula · «no» sin motivo) falla con IDENTIDAD_REQUERIDA para owner, contador, manager y cajero',
       bool_and(pg_temp.err(a, 'IDENTIDAD_REQUERIDA') and pg_temp.err(b, 'IDENTIDAD_REQUERIDA') and pg_temp.err(c, 'IDENTIDAD_REQUERIDA')),
       jsonb_agg(jsonb_build_array(k, a, b, c))::text
  from (select k, pg_temp.alta(k, 'null, null, ''Zzp245 Sin Nada''') a,
               pg_temp.alta(k, 'null, ''si'', ''Zzp245 Sin Cedula''') b,
               pg_temp.alta(k, 'null, ''no'', ''Zzp245 Sin Motivo'', p_sin_fe_motivo => ''x''') c
          from unnest(array['OW', 'CO', 'MA', 'CA']) k) t;
insert into _r245 (caso, ok, detalle)
select '02 ningún alta fallida creó proveedores', not exists (select 1 from public.suppliers where name like 'Zzp245 Sin%'), null;

-- ── 2. Alta con cédula (owner) y la misma cédula por los otros roles devuelve el existente ───────────────────
insert into _x245 values ('E1', pg_temp.alta('OW', '''3-109-245001'', ''si'', null'));
insert into _r245 (caso, ok, detalle)
select '03 owner: alta por cédula (con guiones) → creado, cédula normalizada, nombre comercial y razón social de la FE, origen fe',
       x.j ->> 'accion' = 'creado' and s.cedula = '3109245001' and s.name = 'Zzp245 Frutas del Valle'
       and s.razon_social = 'Zzp245 Frutas Ficticias Sociedad Anonima' and s.razon_social_origen = 'fe' and s.emite_fe = 'si'
       and s.cedula_tipo = '02',
       x.j::text
  from _x245 x left join public.suppliers s on s.id = (x.j ->> 'supplier_id')::uuid where x.k = 'E1';
insert into _r245 (caso, ok, detalle)
select '04 contador, manager y cajero con la misma cédula reciben el EXISTENTE (no se crea otro)',
       bool_and(r ->> 'accion' = 'existente' and r ->> 'supplier_id' = (select j ->> 'supplier_id' from _x245 where k = 'E1'))
       and (select count(*) from public.suppliers where cedula = '3109245001') = 1,
       jsonb_agg(r)::text
  from (select pg_temp.alta(k, '''3109245001'', ''si'', ''Zzp245 Otro Nombre''') r from unnest(array['CO', 'MA', 'CA']) k) t;

-- ── 3. Cajero y manager: cédula solo al crear; datos de pago nunca ───────────────────────────────────────────
insert into _x245 values ('CA1', pg_temp.alta('CA', '''3109245011'', ''si'', ''Zzp245 Verduras Cajero'''));
insert into _x245 values ('MA1', pg_temp.alta('MA', '''3109245012'', ''si'', ''Zzp245 Hielo Manager'', p_razon_social => ''Zzp245 Hielo SRL'''));
insert into _r245 (caso, ok, detalle)
select '05 cajero y manager crean con cédula (razón social a mano = manual) y queda en la bitácora con su rol',
       (select bool_and(j ->> 'accion' = 'creado') from _x245 where k in ('CA1', 'MA1'))
       and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'CA1')
                    and b.columna = 'cedula' and b.accion = 'alta' and b.rol = 'cajero' and b.despues = '3109245011')
       and (select razon_social_origen from public.suppliers where id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'MA1')) = 'manual',
       (select jsonb_agg(j) from _x245 where k in ('CA1', 'MA1'))::text;
insert into _r245 (caso, ok, detalle)
select '06 cajero y manager NO cambian la cédula ni la razón social después (SOLO_DUENO)',
       pg_temp.err(a, 'SOLO_DUENO') and pg_temp.err(b, 'SOLO_DUENO') and pg_temp.err(c, 'SOLO_DUENO')
       and (select cedula from public.suppliers where id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'CA1')) = '3109245011',
       jsonb_build_array(a, b, c)::text
  from (select pg_temp.hace('CA', format('update public.suppliers set cedula = %L where id = %L', '3109245099', (select j ->> 'supplier_id' from _x245 where k = 'CA1'))) a,
               pg_temp.hace('MA', format('update public.suppliers set cedula = %L where id = %L', '3109245099', (select j ->> 'supplier_id' from _x245 where k = 'CA1'))) b,
               pg_temp.hace('CA', format('update public.suppliers set razon_social = %L where id = %L', 'Zzp245 Otra', (select j ->> 'supplier_id' from _x245 where k = 'CA1'))) c) t;
-- (cada llamada se guarda primero: una consulta no ve lo que escriben las funciones que llama en la misma sentencia)
insert into _x245 values ('P_CA', pg_temp.alta('CA', '''3109245021'', ''si'', ''Zzp245 Pago Cajero'', p_cuenta_iban => ''CR00000000000000000001'''));
insert into _x245 values ('P_MA', pg_temp.alta('MA', '''3109245022'', ''si'', ''Zzp245 Pago Manager'', p_email => ''correo-ficticio-uno'''));
insert into _x245 values ('P_CA2', pg_temp.alta('CA', '''3109245023'', ''si'', ''Zzp245 Aviso Cajero'', p_notificar_pago => ''si'''));
insert into _r245 (caso, ok, detalle)
select '07 cajero y manager NO ponen datos de pago en el alta (SOLO_DUENO) y no se crea nada',
       (select bool_and(pg_temp.err(j, 'SOLO_DUENO')) from _x245 where k in ('P_CA', 'P_MA', 'P_CA2'))
       and not exists (select 1 from public.suppliers where cedula in ('3109245021', '3109245022', '3109245023')),
       (select jsonb_agg(j) from _x245 where k in ('P_CA', 'P_MA', 'P_CA2'))::text;
insert into _r245 (caso, ok, detalle)
select '08 cajero y manager NO cambian la cuenta de un proveedor existente (SOLO_DUENO)',
       pg_temp.err(a, 'SOLO_DUENO') and pg_temp.err(b, 'SOLO_DUENO'), jsonb_build_array(a, b)::text
  from (select pg_temp.hace('CA', format('update public.suppliers set cuenta_iban = %L where id = %L', 'CR00000000000000000002', (select j ->> 'supplier_id' from _x245 where k = 'E1'))) a,
               pg_temp.hace('MA', format('update public.suppliers set cuenta_iban = %L where id = %L', 'CR00000000000000000002', (select j ->> 'supplier_id' from _x245 where k = 'E1'))) b) t;

-- ── 4. Contador (D-3): datos de pago, cédula, desactivar; y el aviso de cambio de cuenta ─────────────────────
insert into _x245 values ('CO_IBAN', pg_temp.hace('CO', format('update public.suppliers set cuenta_iban = %L, metodo_pago = %L where id = %L',
                                                               'CR00000000000000004321', 'Transferencia', (select j ->> 'supplier_id' from _x245 where k = 'E1'))));
insert into _x245 values ('OW_IBAN', pg_temp.hace('OW', format('update public.suppliers set cuenta_iban = %L where id = %L',
                                                               'CR00000000000000005555', (select j ->> 'supplier_id' from _x245 where k = 'CA1'))));
insert into _r245 (caso, ok, detalle)
select '09 contador cambia la cuenta y el método (D-3): queda en la bitácora con rol contador e IBAN enmascarado',
       (select j from _x245 where k = 'CO_IBAN') = '{"filas": 1}'
       and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'E1')
                    and b.columna = 'cuenta_iban' and b.rol = 'contador' and b.despues = '••••4321')
       and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'E1')
                    and b.columna = 'metodo_pago' and b.rol = 'contador'),
       (select j from _x245 where k = 'CO_IBAN')::text;
insert into _r245 (caso, ok, detalle)
select '10 aviso: el owner ve el cambio de cuenta del contador; el cambio del propio owner NO avisa; el cajero no ve el aviso',
       (pg_temp.como(pg_temp.u('OW'), format('(select count(*) from public.proveedores_aviso_cuenta_pago where supplier_id = %L and rol = ''contador'' and despues = ''••••4321'')',
                                             (select j ->> 'supplier_id' from _x245 where k = 'E1'))))::int = 1
       and (pg_temp.como(pg_temp.u('OW'), format('(select count(*) from public.proveedores_aviso_cuenta_pago where supplier_id = %L)',
                                                  (select j ->> 'supplier_id' from _x245 where k = 'CA1'))))::int = 0
       and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'CA1')
                    and b.columna = 'cuenta_iban' and b.rol = 'owner')
       and (pg_temp.como(pg_temp.u('CA'), '(select count(*) from public.proveedores_aviso_cuenta_pago)'))::int = 0
       and pg_temp.como(null, '(select count(*) from public.proveedores_aviso_cuenta_pago)') ? 'error',
       (select j from _x245 where k = 'OW_IBAN')::text;
insert into _x245 values ('CO1', pg_temp.alta('CO', '''3109245013'', ''si'', ''Zzp245 Gas Contador'', p_cuenta_iban => ''CR00000000000000007777'', p_email => ''correo-ficticio-dos'''));
insert into _r245 (caso, ok, detalle)
select '11 contador da de alta con cuenta y correo (D-3); el alta con cuenta también queda en el aviso',
       x.j ->> 'accion' = 'creado' and s.cuenta_iban = 'CR00000000000000007777'
       and exists (select 1 from public.proveedores_aviso_cuenta_pago a where a.supplier_id = s.id and a.accion = 'alta' and a.rol = 'contador'),
       x.j::text
  from _x245 x left join public.suppliers s on s.id = (x.j ->> 'supplier_id')::uuid where x.k = 'CO1';
insert into _x245 values ('CO_CED', pg_temp.hace('CO', format('update public.suppliers set cedula = %L, razon_social = %L where id = %L', '3109245014', 'Zzp245 Hielo Corregido SRL', (select j ->> 'supplier_id' from _x245 where k = 'MA1'))));
insert into _x245 values ('CO_OFF', pg_temp.hace('CO', format('update public.suppliers set is_active = false where id = %L', (select j ->> 'supplier_id' from _x245 where k = 'MA1'))));
insert into _x245 values ('CO_DEL', pg_temp.hace('CO', format('delete from public.suppliers where id = %L', (select j ->> 'supplier_id' from _x245 where k = 'MA1'))));
insert into _r245 (caso, ok, detalle)
select '12 contador corrige cédula y razón social de un proveedor (D-3) y desactiva; NO borra',
       a = '{"filas": 1}' and b = '{"filas": 1}' and c = '{"filas": 0}'
       and exists (select 1 from public.suppliers s where s.id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'MA1')
                    and s.cedula = '3109245014' and s.razon_social = 'Zzp245 Hielo Corregido SRL' and s.razon_social_origen = 'manual'
                    and not s.is_active)
       and exists (select 1 from public.suppliers_bitacora b where b.supplier_id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'MA1')
                    and b.columna = 'cedula' and b.accion = 'cambio' and b.rol = 'contador'),
       jsonb_build_array(a, b, c)::text
  from (select (select j from _x245 where k = 'CO_CED') a, (select j from _x245 where k = 'CO_OFF') b,
               (select j from _x245 where k = 'CO_DEL') c) t;

insert into _x245 values ('DESACT', pg_temp.alta('CA', '''3109245014'', ''si'', ''Zzp245 Hielo Otra Vez'''));
insert into _r245 (caso, ok, detalle)
select '27 alta con la cédula de un proveedor DESACTIVADO (no unido): «ya_existe_desactivado» con su id; no crea otro ni lo reactiva',
       x.j ->> 'accion' = 'ya_existe_desactivado'
       and x.j ->> 'supplier_id' = (select j ->> 'supplier_id' from _x245 where k = 'MA1')
       and (select count(*) from public.suppliers where cedula = '3109245014') = 1
       and not (select is_active from public.suppliers where id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'MA1'))
       and not exists (select 1 from public.suppliers where name = 'Zzp245 Hielo Otra Vez'),
       x.j::text
  from _x245 x where x.k = 'DESACT';

-- ── 5. «No emite FE» ─────────────────────────────────────────────────────────────────────────────────────────
insert into _x245 values ('NO_CA', pg_temp.alta('CA', 'null, ''no'', ''Zzp245 Pescador Sin FE'', p_sin_fe_motivo => ''Pescador artesanal ficticio'''));
insert into _x245 values ('NO_CA2', pg_temp.alta('CA', 'null, ''no'', ''zzp245 pescador sin fe'', p_sin_fe_motivo => ''Otra vez'''));
insert into _x245 values ('NO_OW', pg_temp.alta('OW', 'null, ''no'', ''Zzp245 Feria Sin FE'', p_sin_fe_motivo => ''Feria ficticia'''));
insert into _r245 (caso, ok, detalle)
select '13 «no emite FE» del cajero: creado y POR CONFIRMAR (sin confirmación, sin config 207); el mismo nombre otra vez devuelve el existente',
       a.j ->> 'accion' = 'creado' and (a.j ->> 'sin_fe_por_confirmar')::boolean
       and s.emite_fe = 'no' and s.sin_fe_por = pg_temp.u('CA') and s.sin_fe_confirmado_en is null
       and not exists (select 1 from public.proveedor_compras_config g where g.supplier_id = s.id)
       and b.j ->> 'accion' = 'existente' and b.j ->> 'supplier_id' = a.j ->> 'supplier_id',
       jsonb_build_array(a.j, b.j)::text
  from _x245 a, _x245 b, public.suppliers s where a.k = 'NO_CA' and b.k = 'NO_CA2' and s.id = (a.j ->> 'supplier_id')::uuid;
insert into _r245 (caso, ok, detalle)
select '14 «no emite FE» del owner: confirmado y deriva emite_fe = false en proveedor_compras_config de cada local activo',
       o.j ->> 'accion' = 'creado' and s.sin_fe_confirmado_por = pg_temp.u('OW')
       and (select count(*) from public.proveedor_compras_config g where g.supplier_id = s.id and g.emite_fe = false)
           = (select count(*) from public.locations where is_active),
       o.j::text
  from _x245 o, public.suppliers s where o.k = 'NO_OW' and s.id = (o.j ->> 'supplier_id')::uuid;
insert into _r245 (caso, ok, detalle)
select '15 cajero y manager NO cambian emite_fe ni confirman, y no insertan directo con identidad',
       pg_temp.err(a, 'SOLO_DUENO') and pg_temp.err(b, 'SOLO_DUENO') and pg_temp.err(c, 'SOLO_DUENO'),
       jsonb_build_array(a, b, c)::text
  from (select pg_temp.hace('CA', format('update public.suppliers set emite_fe = ''no'', sin_fe_motivo = ''para saltear'' where id = %L', (select j ->> 'supplier_id' from _x245 where k = 'CA1'))) a,
               pg_temp.hace('MA', format('update public.suppliers set sin_fe_confirmado_por = %L, sin_fe_confirmado_en = now() where id = %L', pg_temp.u('MA'), (select j ->> 'supplier_id' from _x245 where k = 'NO_CA'))) b,
               pg_temp.hace('CA', 'insert into public.suppliers (name, emite_fe, sin_fe_motivo) values (''Zzp245 Directo'', ''no'', ''directo'')') c) t;

-- ── 6. Receptor y foto contra FE ─────────────────────────────────────────────────────────────────────────────
insert into _x245 values ('REC_OW', pg_temp.alta('OW', '''3101999245'', ''si'', ''Zzp245 Nosotros'''));
insert into _x245 values ('REC_CA', pg_temp.alta('CA', '''3-101-999245'', ''si'', ''Zzp245 Nosotros Foto'', p_documento_id => ''00000000-0000-4000-8245-00000000d002'''));
insert into _r245 (caso, ok, detalle)
select '16 alta con la cédula del receptor (nuestra sociedad) se rechaza, también si viene de la foto',
       (select bool_and(pg_temp.err(j, 'CEDULA_RECEPTOR')) from _x245 where k in ('REC_OW', 'REC_CA'))
       and not exists (select 1 from public.suppliers where cedula = '3101999245'),
       (select jsonb_agg(j) from _x245 where k in ('REC_OW', 'REC_CA'))::text;
insert into _x245 values ('FOTO', pg_temp.alta('CA', '''3109245092'', ''si'', null, p_documento_id => ''00000000-0000-4000-8245-00000000d001'''));
insert into _r245 (caso, ok, detalle)
select '17 foto con FE enlazada: la cédula de la FE MANDA sobre la que leyó la IA (y lo avisa)',
       x.j ->> 'accion' = 'creado' and x.j ->> 'cedula' = '3109245002' and (x.j ->> 'cedula_corregida_por_fe')::boolean
       and s.cedula = '3109245002' and s.razon_social_origen = 'fe'
       and not exists (select 1 from public.suppliers where cedula = '3109245092'),
       x.j::text
  from _x245 x left join public.suppliers s on s.id = (x.j ->> 'supplier_id')::uuid where x.k = 'FOTO';

-- ── 7. Búsqueda ──────────────────────────────────────────────────────────────────────────────────────────────
insert into _x245
select 'B_' || k || '_' || q, pg_temp.como(pg_temp.u(k), format('public.proveedor_buscar(%L)', t))
  from unnest(array['OW', 'CO', 'MA', 'CA']) k,
       (values ('nom', 'zzp245'), ('rec', '3101999245'), ('recp', '310199'), ('nuestra', 'Nuestra Marca'), ('hac', '3109245003')) v(q, t);
insert into _r245 (caso, ok, detalle)
select '18 búsqueda: NUNCA devuelve la cédula del receptor (por cédula, por prefijo ni por el nombre de su FE), para ningún rol',
       bool_and(not (x.j::text like '%3101999245%') and jsonb_typeof(x.j) = 'array'),
       jsonb_object_agg(x.k, x.j)::text
  from _x245 x where x.k ~ '^B_.*_(rec|recp|nuestra|nom)$';
insert into _r245 (caso, ok, detalle)
select '19 búsqueda por nombre: proveedores, emisor de FE sin proveedor y caché de Hacienda; un proveedor activo no se repite como emisor',
       exists (select 1 from jsonb_array_elements(x.j) e where e ->> 'tipo' = 'proveedor' and e ->> 'cedula' = '3109245001' and (e ->> 'n_fe')::int = 2)
       and not exists (select 1 from jsonb_array_elements(x.j) e where e ->> 'tipo' = 'emisor' and e ->> 'cedula' = '3109245001')
       and exists (select 1 from jsonb_array_elements(x.j) e where e ->> 'tipo' = 'emisor' and e ->> 'cedula' = '3109245004'
                     and e ->> 'nombre' = 'Zzp245 Mariscos Ficticios Limitada' and (e ->> 'n_fe')::int = 1)
       and exists (select 1 from jsonb_array_elements(h.j) e where e ->> 'tipo' = 'hacienda' and e ->> 'nombre' = 'Zzp245 Hacienda Ficticia Limitada'),
       x.j::text
  from _x245 x, _x245 h where x.k = 'B_CA_nom' and h.k = 'B_CA_hac';
insert into _r245 (caso, ok, detalle)
select '20 búsqueda: régimen y situación de Hacienda solo owner y contador; al cajero y al manager ninguna clave de plata',
       (select bool_and(e ? 'regimen') from _x245 x, jsonb_array_elements(x.j) e where x.k in ('B_OW_hac', 'B_CO_hac') and e ->> 'tipo' = 'hacienda')
       and (select bool_and(not (e ? 'regimen') and not (e ? 'situacion')) from _x245 x, jsonb_array_elements(x.j) e
             where x.k in ('B_MA_hac', 'B_CA_hac') and e ->> 'tipo' = 'hacienda')
       and not exists (select 1 from _x245 x, jsonb_array_elements(x.j) e, jsonb_object_keys(e) kk
                        where x.k like 'B_CA_%' and kk not in ('tipo', 'supplier_id', 'nombre', 'razon_social', 'cedula', 'activo', 'emite_fe',
                                                                'fusionado_en', 'categoria', 'n_fe', 'cedula_tipo', 'ultima')),
       (select j from _x245 where k = 'B_CA_hac')::text;
insert into _r245 (caso, ok, detalle)
select '21 ACL: anon no ejecuta alta ni búsqueda ni lee la caché; la caché la lee el contador y no el cajero',
       pg_temp.como(null, 'public.proveedor_buscar(''zzp245'')') ? 'error'
       and pg_temp.como(null, 'public.proveedor_alta(''3109245031'', ''si'', ''Zzp245 Anon'')') ? 'error'
       and pg_temp.como(null, '(select count(*) from public.hacienda_contribuyentes)') ? 'error'
       and (pg_temp.como(pg_temp.u('CO'), '(select count(*) from public.hacienda_contribuyentes where cedula = ''3109245003'')'))::int = 1
       and (pg_temp.como(pg_temp.u('CA'), '(select count(*) from public.hacienda_contribuyentes)'))::int = 0
       and pg_temp.hace('CO', 'insert into public.hacienda_contribuyentes (cedula, resultado, nombre) values (''3109245032'', ''ok'', ''x'')') ? 'error',
       null;

-- ── 8. Contrato de Caja y caminos de la 231 ──────────────────────────────────────────────────────────────────
insert into _x245 values ('CAJA', pg_temp.hace('CA', 'insert into public.suppliers (name, category, moneda, ciclo_pago, metodo_pago) values (''Zzp245 Alta Caja Hoy'', ''Otros'', ''CRC'', ''Semanal'', ''Efectivo'')'));
insert into _x245 values ('CAJA_ED', pg_temp.hace('CA', 'update public.suppliers set name = ''Zzp245 Alta Caja Hoy Editado'', category = ''Verduras'', contact = ''ficticio'' where name = ''Zzp245 Alta Caja Hoy'''));
insert into _r245 (caso, ok, detalle)
select '22 contrato de Caja en la base: el alta y la edición de hoy (nombre, categoría, método) siguen andando; nace sin_definir',
       (select j from _x245 where k = 'CAJA') = '{"filas": 1}' and (select j from _x245 where k = 'CAJA_ED') = '{"filas": 1}'
       and exists (select 1 from public.suppliers where name = 'Zzp245 Alta Caja Hoy Editado' and emite_fe = 'sin_definir' and cedula is null),
       (select jsonb_agg(j) from _x245 where k in ('CAJA', 'CAJA_ED'))::text;
insert into _x245 values ('DESV', pg_temp.hace('OW', 'update public.fe_emisor_proveedor set activo = false where cedula = ''3109245001'''));
insert into _r245 (caso, ok, detalle)
select '23 231: desvincular el emisor (Cruce → Ficha) sigue andando y el proveedor pasa a sin_definir (no frena)',
       (select j from _x245 where k = 'DESV') = '{"filas": 1}'
       and exists (select 1 from public.suppliers s where s.id = (select (j ->> 'supplier_id')::uuid from _x245 where k = 'E1')
                    and s.cedula is null and s.emite_fe = 'sin_definir'),
       (select j from _x245 where k = 'DESV')::text;
insert into _r245 (caso, ok, detalle)
select '24 I5: cash_movements idéntico (filas y huella)',
       (select n from _caja245) = (select count(*) from public.cash_movements)
       and (select huella from _caja245) = (select md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')) from public.cash_movements m),
       null;

-- ── 9. P2: volumen de prod (10-dic: 92 proveedores, 1 269 FE de 57 emisores). Se suma lo que falta, ficticio ──
insert into public.fe_comprobantes (location_id, clave, tipo, fecha_emision, emisor_cedula, emisor_tipo_id, emisor_nombre,
                                    emisor_nombre_comercial, receptor_cedula, moneda, xml_path, xml_sha256, estado_parseo, fuente)
select 'santa-teresa', lpad((300000 + g)::text, 50, '8'), 'factura', now() - (g % 200 || ' days')::interval,
       '3109246' || lpad((g % 60)::text, 3, '0'), '02', 'Zzp246 Emisor Volumen ' || (g % 60), null, '3101999245', 'CRC',
       'p246/' || g || '.xml', md5('p246' || g) || md5('y' || g), 'ok', 'p245'
  from generate_series(1, greatest(1300 - (select count(*) from public.fe_comprobantes), 0)) g;
insert into public.suppliers (name, aliases)
select 'Zzp246 Proveedor Volumen ' || g, array['Zzp246 alias ' || g]
  from generate_series(1, greatest(100 - (select count(*) from public.suppliers), 0)) g;
create function pg_temp.ms(p_k text, p_sql text) returns jsonb language plpgsql as $f$
declare t0 timestamptz := clock_timestamp(); r jsonb;
begin
  r := pg_temp.como(pg_temp.u(p_k), p_sql);
  return jsonb_build_object('n', case when jsonb_typeof(r) = 'array' then jsonb_array_length(r) end, 'error', r -> 'error',
                            'ms', round(extract(epoch from clock_timestamp() - t0) * 1000));
end $f$;
insert into _r245 (caso, ok, detalle)
select '25 P2 (≥ 1 300 FE, ≥ 100 proveedores): búsqueda por nombre, por cédula y alta, cada una < 500 ms y sin error',
       bool_and((v ->> 'ms')::numeric < 500 and coalesce(jsonb_typeof(v -> 'error'), 'null') = 'null'),
       jsonb_object_agg(k, v)::text || ' · FE ' || (select count(*) from public.fe_comprobantes) || ' · proveedores ' || (select count(*) from public.suppliers)
  from (select 'buscar_nombre' k, pg_temp.ms('CA', 'public.proveedor_buscar(''volumen'')') v
        union all select 'buscar_cedula', pg_temp.ms('CA', 'public.proveedor_buscar(''3109246'')')
        union all select 'buscar_alias', pg_temp.ms('OW', 'public.proveedor_buscar(''alias 7'')')
        union all select 'alta_existente', pg_temp.ms('CA', 'public.proveedor_alta(''3109245002'', ''si'', null)')
        union all select 'alta_nueva', pg_temp.ms('CA', 'public.proveedor_alta(''3109246007'', ''si'', null)')) x;

-- ── 10. Rollback: todo vuelve (el propio rollback comprueba md5 de las dos funciones y la política) ──────────
select set_config('satori.rollback_245', 'forzar', true);
-- @@245R@@   (aquí va el cuerpo de scripts/sql/245_rollback.sql sin begin/commit)
insert into _r245 (caso, ok, detalle)
select '26 rollback: sin columnas ni funciones nuevas; los proveedores de antes con nombre, cédula, estado y updated_at idénticos; el cajero vuelve a no poder poner cédula',
       to_regprocedure('public.proveedor_buscar(text,integer)') is null
       and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'suppliers' and column_name = 'emite_fe')
       and not exists (select 1 from _antes245 a join public.suppliers s using (id)
                        where (a.name, a.cedula, a.is_active, a.updated_at) is distinct from (s.name, s.cedula, s.is_active, s.updated_at))
       and pg_temp.err(pg_temp.hace('CA', 'insert into public.suppliers (name, cedula) values (''Zzp245 Post Rollback'', ''3109245041'')'), 'SOLO_DUENO'),
       null;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r245;

-- ASSERT: cada caso que falla sale como WARNING («245 FALLA <caso> — <detalle>»), después el resumen y, si falla alguno o
-- faltan casos, la transacción ABORTA con «245-FALLAN: <casos> · pasaron X / fallaron Y».
do $$
declare
  r record;
  v_esp constant int := 28;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r245 where ok is not true order by n loop
    raise warning '245 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r245;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '245 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '245 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '245-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
