-- 282_pruebas · Llave de la línea de FE por descripción cuando el código comercial es el CABYS.
-- STAGING (o Postgres 16 local) en UNA transacción descartada: arma datos ficticios con reglas «viejas», sincroniza,
-- aplica la 282, vuelve a sincronizar y compara; corre las MUTACIONES (cada una en una subtransacción que se deshace),
-- mide P2 (volumen de prod ×3), aplica el rollback y termina en un error que descarta todo. Nunca prod.
-- Se arma con scripts/sql/282_pruebas.py. Resultado: «282-OK …» o «282-FALLAN …».
--
-- MARCADORES: «-- @@282@@» → cuerpo de la 282 sin begin/commit; «-- @@282R@@» → cuerpo del rollback sin begin/commit.
--
-- Todo ficticio. Local p282a. OW owner ficticio. Proveedores (cédulas 3101000282NN):
--   01 manda el CABYS como código en todas sus líneas (dos vinos ficticios) → regla vieja a un «surtido»
--   02 igual, pero la regla vieja es a una CUENTA
--   03 código propio (no cambia) · 04 sin código (no cambia) · 05 código = CABYS sin ninguna regla (líneas nuevas)
begin;
insert into supabase_migrations.schema_migrations (version, name) values ('279', 'club_link_equipo_negocio') on conflict (version) do nothing;
delete from supabase_migrations.schema_migrations where version = '282';

create temp table _r282 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r282 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _m282 (mut text, cae boolean) on commit drop;

insert into public.locations (id, name) values ('p282a', 'Local Ficticio 282') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8282-0000000000a0', '{"full_name":"Dueño Ficticio 282"}'::jsonb);
update public.profiles set role = 'owner'::public.user_role, is_active = true where id = '00000000-0000-4000-8282-0000000000a0';

create function pg_temp.como_owner(p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-4000-8282-0000000000a0', 'role', 'authenticated')::text, true);
  set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
exception when others then
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
create function pg_temp.ced(n integer) returns text language sql immutable as $$ select '3101000282' || lpad(n::text, 2, '0') $$;
create function pg_temp.prod(p_id uuid, p_nombre text, p_unidad text) returns void language sql as $$
  insert into public.inv_productos (id, location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol,
                                    unidad_base, contenido_base, contenido_origen)
  select p_id, 'p282a', p_nombre, p_unidad, 'barra', 'vinos', 'vinos', '00000000-0000-4000-8282-0000000000a0', 'owner',
         (b).base, (b).contenido, case when (b).base is not null then 'medida' end
    from (select public._inv_base_de_unidad(p_unidad) as b) x $$;
-- una FE con sus líneas: p_lineas = [[codigo, cabys, detalle, cantidad, subtotal], …]
create function pg_temp.fe(p_n integer, p_prov integer, p_fecha date, p_lineas jsonb) returns uuid language plpgsql as $$
declare v_id uuid := ('00000000-0000-4000-8282-' || lpad(p_n::text, 12, '0'))::uuid; l jsonb; i int := 0;
begin
  insert into public.fe_comprobantes (id, location_id, clave, tipo, fecha_emision, emisor_cedula, moneda, tipo_cambio,
                                      total_comprobante, xml_path, xml_sha256, estado_parseo, fuente)
  values (v_id, 'p282a', '50618122600' || pg_temp.ced(p_prov) || lpad(p_n::text, 27, '0'), 'factura',
          (p_fecha::text || ' 12:00-06')::timestamptz, pg_temp.ced(p_prov), 'CRC', 1, 1000, 'p282/' || p_n, md5(p_n::text) || md5('x' || p_n), 'ok', 'correo');
  for l in select * from jsonb_array_elements(p_lineas) loop
    i := i + 1;
    insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, subtotal, monto_total)
    values (v_id, i, l ->> 0, l ->> 1, l ->> 2, (l ->> 3)::numeric, 'Unid', (l ->> 4)::numeric, (l ->> 4)::numeric);
  end loop;
  return v_id;
end $$;
-- regla con la fórmula VIEJA (la 208): así quedan hoy en prod
create function pg_temp.regla(p_id uuid, p_prov integer, p_cod text, p_cabys text, p_det text, p_prod uuid, p_factor numeric, p_cuenta text default null)
returns void language plpgsql as $$
declare v_llave text := case when nullif(btrim(coalesce(p_cod, '')), '') is not null then 'c|' || btrim(p_cod) || '|unid'
                             else 'd|' || coalesce(nullif(p_cabys, ''), '-') || '|' || coalesce(public._inv_norm(p_det), '-') || '|unid' end;
begin
  if p_cuenta is null then
    insert into public.inv_linea_producto (id, location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
    values (p_id, 'p282a', pg_temp.ced(p_prov), v_llave, nullif(p_cod, ''), p_cabys, public._inv_norm(p_det), 'unid', p_prod, p_factor, '00000000-0000-4000-8282-0000000000a0', 'owner');
  else
    insert into public.fe_linea_cuenta (id, location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, cuenta_pl, creado_por, creado_rol)
    values (p_id, 'p282a', pg_temp.ced(p_prov), v_llave, nullif(p_cod, ''), p_cabys, public._inv_norm(p_det), 'unid', p_cuenta, '00000000-0000-4000-8282-0000000000a0', 'owner');
  end if;
end $$;

select pg_temp.prod('00000000-0000-4000-8282-00000000b001', 'Vinos ficticios (surtido)', 'litro');
select pg_temp.prod('00000000-0000-4000-8282-00000000b003', 'Artículo ficticio con código', 'ud');
select pg_temp.prod('00000000-0000-4000-8282-00000000b004', 'Artículo ficticio sin código', 'ud');
select pg_temp.fe(1, 1, current_date - 20, '[["9990000000001","9990000000001","VINO FICTICIO TINTO 750ML",6,30000],["9990000000001","9990000000001","Vino Ficticio Blanco",6,24000]]');
select pg_temp.fe(2, 1, current_date - 10, '[["9990000000001","9990000000001","vino  ficticio tinto 750ml",12,60000]]');
select pg_temp.fe(3, 2, current_date - 10, '[["9990000000002","9990000000002","Servicio ficticio mensual",1,5000]]');
select pg_temp.fe(4, 3, current_date - 10, '[["ABC-1","9990000000003","Producto ficticio A",2,4000],["ABC-1","9990000000003","Producto ficticio A otra descripción",1,2000]]');
select pg_temp.fe(5, 4, current_date - 10, '[["","9990000000004","Producto ficticio sin código",3,3000]]');
select pg_temp.regla('00000000-0000-4000-8282-00000000c001', 1, '9990000000001', '9990000000001', 'vino ficticio tinto', '00000000-0000-4000-8282-00000000b001', 0.75);
select pg_temp.regla('00000000-0000-4000-8282-00000000c002', 2, '9990000000002', '9990000000002', 'servicio', null, null, 'alimentos');
select pg_temp.regla('00000000-0000-4000-8282-00000000c003', 3, 'ABC-1', '9990000000003', 'x', '00000000-0000-4000-8282-00000000b003', 1);
select pg_temp.regla('00000000-0000-4000-8282-00000000c004', 4, '', '9990000000004', 'Producto ficticio sin código', '00000000-0000-4000-8282-00000000b004', 1);

-- proveedor 09: mismo código para dos líneas, una con código = CABYS y otra con OTRO CABYS → «se_queda»
select pg_temp.prod('00000000-0000-4000-8282-00000000b009', 'Artículo ficticio 09', 'ud');
select pg_temp.fe(9, 9, current_date - 5, '[["9990000000009","9990000000009","Cosa ficticia nueve a",1,1000],["9990000000009","9990000000010","Cosa ficticia nueve b",1,1000]]');
select pg_temp.regla('00000000-0000-4000-8282-00000000c009', 9, '9990000000009', '9990000000009', 'x', '00000000-0000-4000-8282-00000000b009', 1);
select pg_temp.r('C0 sincronizar antes (owner)', (pg_temp.como_owner($$public.inv_compras_sincronizar('p282a')$$) ->> 'resultado') = 'ok',
  pg_temp.como_owner($$public.inv_compras_sincronizar('p282a')$$)::text);
create temp table _antes on commit drop as
  select m.origen_linea, m.producto_id, m.cantidad, m.costo_unitario, m.estado, m.regla_id
    from public.inv_movimientos m where m.location_id = 'p282a' and m.estado <> 'reemplazado';
create temp table _reglas_antes on commit drop as
  select id, llave, vigente from public.inv_linea_producto where location_id = 'p282a'
  union all select id, llave, vigente from public.fe_linea_cuenta where location_id = 'p282a';
select pg_temp.r('C1 antes: el surtido tiene las 3 líneas del proveedor 01 y el 09 sus 2', (select count(*) from _antes where producto_id = '00000000-0000-4000-8282-00000000b001') = 3
and (select count(*) from _antes where producto_id = '00000000-0000-4000-8282-00000000b009') = 2);

-- @@282@@   (aquí va el cuerpo de la 282 sin begin/commit)

-- ── la llave ──────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.chk_llave() returns boolean language sql as $$
  select public._inv_llave('9990000000001', '9990000000001', 'Vino Ficticio Tinto', 'unid')
         <> public._inv_llave('9990000000001', '9990000000001', 'Vino Ficticio Blanco', 'unid')
     and public._inv_llave(' 9990000000001 ', '9990000000001', 'Vino Ficticio Tinto', 'unid') = 'd|9990000000001|vino ficticio tinto|unid'
     and public._inv_llave('ABC-1', '9990000000003', 'uno', 'unid') = public._inv_llave('ABC-1', '9990000000003', 'dos', 'unid')
     and public._inv_llave('ABC-1', '9990000000003', 'uno', 'unid') = 'c|ABC-1|unid'
     and public._inv_llave('ABC-1', null, 'uno', 'kg') = 'c|ABC-1|kg'
     and public._inv_llave(null, null, null, null) = 'd|-|-|s/u' $$;
select pg_temp.r('C2 mismo CABYS-código y distinta descripción → llaves distintas; otro código igual que antes', pg_temp.chk_llave());
create function pg_temp.chk_norm() returns boolean language sql as $$
  select public._inv_norm_llave('Queso ficticio LOTE L-2231 vence 12/2027') = 'queso ficticio'
     and public._inv_norm_llave('Jugo ficticio 01/05/2026 hasta 31/05/2026') = 'jugo ficticio hasta'
     and public._inv_norm_llave('Leche ficticia fv: 2027-01-15 1L') = 'leche ficticia 1l'
     and public._inv_norm_llave('Atún ficticio 15.03.26') = 'atun ficticio'
     and public._inv_norm_llave('Broca ficticia 1/4 9/16 1-3/16') = 'broca ficticia 1/4 9/16 1-3/16'
     and public._inv_norm_llave('Vino ficticio 75cl 2021') = 'vino ficticio 75cl 2021'
     and public._inv_norm_llave('Lotes ficticios 5 kg') = 'lotes ficticios 5 kg'
     and public._inv_norm_llave('Lata ficticia lote 6 latas') = 'lata ficticia lote 6 latas'
     and public._inv_norm_llave('Lata ficticia lote 6 latas') <> public._inv_norm_llave('Lata ficticia lote 12 latas')
     and public._inv_norm_llave('Pan ficticio lote: 77 x') = 'pan ficticio x'
     and public._inv_norm_llave('Pan ficticio lote 88A x') = 'pan ficticio x'
and public._inv_norm_llave('Harina ficticia lote 6kg') = 'harina ficticia lote 6kg'
and public._inv_norm_llave('Harina ficticia lote 6kg') <> public._inv_norm_llave('Harina ficticia lote 12kg')
     and public._inv_norm_llave('Caja ficticia 12/6/24') = 'caja ficticia 12/6/24'
     and public._inv_norm_llave('Caja ficticia 2026-13-01') = 'caja ficticia 2026-13-01'
     and public._inv_norm_llave('   ') is null $$;
select pg_temp.r('C3 descripción para la llave: sin lote ni fechas, sin tocar tamaños ni fracciones', pg_temp.chk_norm());

-- ── el pase de reglas ─────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.chk_pase() returns boolean language sql as $$
  select not (select vigente from public.inv_linea_producto where id = '00000000-0000-4000-8282-00000000c001')
     and (select count(*) from public.inv_linea_producto r where r.vigente and r.proveedor = pg_temp.ced(1)
           and r.producto_id = '00000000-0000-4000-8282-00000000b001' and r.factor = 0.75 and r.llave like 'd|9990000000001|%') = 2
     and not (select vigente from public.fe_linea_cuenta where id = '00000000-0000-4000-8282-00000000c002')
     and exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.proveedor = pg_temp.ced(2) and r.cuenta_pl = 'alimentos'
                  and r.llave = 'd|9990000000002|servicio ficticio mensual|unid') $$;
select pg_temp.r('C4 la regla CABYS (producto y cuenta) pasa a una por descripción, mismo destino y factor', pg_temp.chk_pase());
select pg_temp.r('C5 bitácora: 4 nuevas y 1 «se_queda», con líneas', (select count(*) from public.inv_llave_282 where resultado = 'nueva' and lineas > 0) = 4
and (select count(*) from public.inv_llave_282 where resultado = 'se_queda' and regla_vieja = '00000000-0000-4000-8282-00000000c009') = 1
  and (select sum(lineas) from public.inv_llave_282 where regla_vieja = '00000000-0000-4000-8282-00000000c001') = 3);
select pg_temp.r('C6 las reglas con código propio y sin código siguen iguales (misma fila, vigente, misma llave)',
  (select bool_and(r.vigente and r.llave = a.llave) from _reglas_antes a
     join public.inv_linea_producto r on r.id = a.id
    where a.id in ('00000000-0000-4000-8282-00000000c003', '00000000-0000-4000-8282-00000000c004')));
create function pg_temp.chk_resuelve() returns boolean language sql as $$
  -- toda línea que antes tenía artículo sigue teniendo una regla vigente con su llave nueva al MISMO artículo
  select bool_and(exists (select 1 from public.inv_linea_producto r
                           where r.vigente and r.location_id = 'p282a' and r.proveedor = c.emisor_cedula and r.producto_id = a.producto_id
                             and r.llave = public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))))
    from _antes a
    join public.fe_comprobantes c on a.origen_linea like 'fe:' || c.clave || ':%'
    join public.fe_lineas l on l.comprobante_id = c.id and a.origen_linea = 'fe:' || c.clave || ':' || l.numero_linea $$;
select pg_temp.r('C7 una regla vieja sigue resolviendo: cada línea mapeada tiene regla vigente al mismo artículo', pg_temp.chk_resuelve());

-- sincronizar después: mismas compras (artículo, cantidad, costo), todas vigentes
select pg_temp.r('C8 sincronizar después (owner)', (pg_temp.como_owner($$public.inv_compras_sincronizar('p282a')$$) ->> 'resultado') = 'ok');
create function pg_temp.chk_costos() returns boolean language sql as $$
  -- por cada línea que contaba antes: exactamente una compra vigente, con el mismo artículo, cantidad, costo y estado
  select bool_and((select count(*) from public.inv_movimientos m where m.origen_linea = a.origen_linea and m.estado <> 'reemplazado') = 1
                  and exists (select 1 from public.inv_movimientos m where m.origen_linea = a.origen_linea and m.estado = a.estado
                               and m.producto_id = a.producto_id and m.cantidad = a.cantidad and m.costo_unitario = a.costo_unitario))
    from _antes a $$;
select pg_temp.r('C9 ningún costo ni cantidad cambia: mismas compras vigentes', pg_temp.chk_costos(),
  (select string_agg(m.origen_linea || ' ' || m.estado, ', ') from public.inv_movimientos m where m.location_id = 'p282a'));

-- líneas nuevas: una descripción que no estaba NO se liga sola; la que ya estaba sí (es la misma decisión)
select pg_temp.fe(6, 1, current_date - 1, '[["9990000000001","9990000000001","Vino Ficticio Rosado",6,27000],["9990000000001","9990000000001","VINO FICTICIO BLANCO",6,24000]]');
select pg_temp.fe(7, 5, current_date - 1, '[["9990000000005","9990000000005","Cosa ficticia uno",1,1000],["9990000000005","9990000000005","Cosa ficticia dos",1,1000]]');
select pg_temp.como_owner($$public.inv_compras_sincronizar('p282a')$$);
create function pg_temp.chk_nueva() returns boolean language sql as $$
  select not exists (select 1 from public.inv_movimientos m where m.origen_linea = 'fe:' || (select clave from public.fe_comprobantes where id = '00000000-0000-4000-8282-000000000006') || ':1')
     and exists (select 1 from public.inv_movimientos m where m.estado = 'vigente' and m.producto_id = '00000000-0000-4000-8282-00000000b001'
                  and m.origen_linea = 'fe:' || (select clave from public.fe_comprobantes where id = '00000000-0000-4000-8282-000000000006') || ':2')
     and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = 'd|9990000000001|vino ficticio rosado|unid') $$;
select pg_temp.r('C10 vino nuevo: sin regla ni compra (va a «sin asociar»); el ya decidido sigue', pg_temp.chk_nueva());
select pg_temp.r('C11 inv_cola: el proveedor 05 sale con DOS grupos (una llave por descripción)',
  (select count(*) from jsonb_array_elements(pg_temp.como_owner($$public.inv_cola('p282a')$$) -> 'grupos') g where g ->> 'proveedor' = pg_temp.ced(5)) = 2,
  left(pg_temp.como_owner($$public.inv_cola('p282a')$$)::text, 300));
-- resolver una línea nueva por la app: la regla queda con la llave por descripción
create temp table _c12 on commit drop as
  select pg_temp.como_owner($$public.inv_linea_resolver('p282a', pg_temp.ced(1), '9990000000001', '9990000000001', 'Vino Ficticio Rosado', 'Unid', 'producto', '00000000-0000-4000-8282-00000000b001'::uuid, 0.75, null)$$) as j;
select pg_temp.r('C12 inv_linea_resolver con código = CABYS crea la regla por descripción',
  (select j ->> 'resultado' from _c12) = 'asociada'
  and exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = 'd|9990000000001|vino ficticio rosado|unid'),
  (select j::text from _c12));

-- ── guardas ───────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.guarda_falla(p_sql text) returns boolean language plpgsql as $$
begin
  begin execute p_sql; exception when others then return sqlerrm like '282:%'; end;
  return false;
end $$;
select pg_temp.r('G1 la 282 no corre dos veces (objetos ya existen)', pg_temp.guarda_falla($q$
  do $x$ begin if to_regprocedure('public._inv_norm_llave(text)') is not null then raise exception '282: ya existen objetos de la 282'; end if; end $x$ $q$));

-- ── G2: otra regla vigente con la llave nueva y OTRO destino → la migración frena ─────────────────────────────────
select pg_temp.prod('00000000-0000-4000-8282-00000000b008', 'Artículo ficticio 08', 'ud');
select pg_temp.prod('00000000-0000-4000-8282-00000000b018', 'Artículo ficticio 08 otro', 'ud');
select pg_temp.fe(8, 8, current_date - 5, '[["9990000000008","9990000000008","Cosa ficticia ocho",1,1000]]');
select pg_temp.regla('00000000-0000-4000-8282-00000000c008', 8, '9990000000008', '9990000000008', 'x', '00000000-0000-4000-8282-00000000b008', 1);
insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
values ('p282a', pg_temp.ced(8), 'd|9990000000008|cosa ficticia ocho|unid', '9990000000008', '9990000000008', 'cosa ficticia ocho', 'unid',
        '00000000-0000-4000-8282-00000000b018', 1, '00000000-0000-4000-8282-0000000000a0', 'owner');
-- el bloque «do $pase282$ … $pase282$;» de la 282, tal cual, para correrlo otra vez (G2, G3) y mutarlo (m8, m9)
create temp table _pase on commit drop as select $blq$
-- @@282PASE@@
$blq$::text as t;
select pg_temp.r('G2 otra regla vigente con la llave nueva y otro destino: frena', pg_temp.guarda_falla((select t from _pase)));
-- mismo destino: se deja («ya_habia») y la vieja se reemplaza
update public.inv_linea_producto set producto_id = '00000000-0000-4000-8282-00000000b008' where vigente and llave = 'd|9990000000008|cosa ficticia ocho|unid';
-- ── G3: mismo código con OTRO CABYS → esas líneas siguen con la llave vieja: la regla vieja se queda ─────────────────
create function pg_temp.chk_se_queda() returns boolean language sql as $$
  select (select vigente from public.inv_linea_producto where id = '00000000-0000-4000-8282-00000000c009')
     and exists (select 1 from public.inv_linea_producto r where r.vigente and r.llave = 'd|9990000000009|cosa ficticia nueve a|unid'
                  and r.producto_id = '00000000-0000-4000-8282-00000000b009')
     and public._inv_llave('9990000000009', '9990000000010', 'Cosa ficticia nueve b', 'unid') = 'c|9990000000009|unid'
     and not (select vigente from public.inv_linea_producto where id = '00000000-0000-4000-8282-00000000c008')
     and exists (select 1 from public.inv_llave_282 where regla_vieja = '00000000-0000-4000-8282-00000000c008' and resultado = 'ya_habia') $$;
create function pg_temp.mutar_datos0(p_nombre text, p_sql text, p_chequeo text) returns void language plpgsql as $f$
declare v_ok boolean;
begin
  begin
    execute p_sql;
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m282 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar_datos0('m8 sin «se_queda» (la vieja se apaga)', replace((select t from _pase), 'if not v_queda then', 'if true then'), 'pg_temp.chk_se_queda()');
create function pg_temp.chk_m9() returns boolean language sql as $$
  select pg_temp.guarda_falla(replace((select t from _pase), $a$raise exception '282: la llave$a$, $a$raise notice '282: la llave$a$)) $$;
select pg_temp.mutar_datos0('m9 «ya_habia» sin mirar el destino (no frena)', $$update public.inv_linea_producto set producto_id = '00000000-0000-4000-8282-00000000b018' where vigente and llave = 'd|9990000000008|cosa ficticia ocho|unid'$$, 'pg_temp.chk_m9()');
do $g3$ begin execute (select t from _pase); end $g3$;
select pg_temp.r('G3 mismo código con otro CABYS: la vieja se queda; mismo destino: «ya_habia»', pg_temp.chk_se_queda());

-- ── mutaciones ────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.mutar(p_nombre text, p_fn text, p_de text, p_a text, p_chequeo text) returns void language plpgsql as $f$
declare v_def text; v_ok boolean;
begin
  begin
    select pg_get_functiondef(p_fn::regprocedure) into v_def;
    if position(p_de in v_def) = 0 then raise exception 'ancla no encontrada'; end if;
    execute replace(v_def, p_de, p_a);
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m282 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
-- mutación de datos: deshace el pase (la vieja vuelve, las nuevas salen) y corre el chequeo
create function pg_temp.mutar_datos(p_nombre text, p_sql text, p_chequeo text) returns void language plpgsql as $f$
declare v_ok boolean;
begin
  begin
    execute p_sql;
    execute 'select (' || p_chequeo || ')' into v_ok;
    raise exception '%', case when v_ok then 'MUT:se_cumple' else 'MUT:cae' end;
  exception when others then
    insert into _m282 values (p_nombre, case sqlerrm when 'MUT:cae' then true when 'MUT:se_cumple' then false end);
  end;
end $f$;
select pg_temp.mutar('m1 código = CABYS sigue por código', 'public._inv_llave(text,text,text,text)',
  'and btrim(p_codigo) is distinct from nullif(btrim(coalesce(p_cabys, '''')), '''')', '', 'pg_temp.chk_llave()');
select pg_temp.mutar('m2 sin quitar lote', 'public._inv_norm_llave(text)', 'lote?(?![a-z])', 'lotezzz', 'pg_temp.chk_norm()');
select pg_temp.mutar('m3 sin quitar fechas dd/mm/aaaa', 'public._inv_norm_llave(text)', '/(19|20)[0-9]{2}|', '/zz|', 'pg_temp.chk_norm()');
select pg_temp.mutar('m7 lote sin forma de código', 'public._inv_norm_llave(text)', '(?:[:#]\s*[a-z0-9-]*[0-9][a-z0-9-]*|', '(?:[:#]?\s*[a-z0-9-]*[0-9][a-z0-9-]*|', 'pg_temp.chk_norm()');
select pg_temp.mutar('m7c lote con unidades (6kg)', 'public._inv_norm_llave(text)', '(?!(?:kg|gr|g|ml|lt|l|cl|oz|lb|ud|un)(?![a-z0-9]))', '', 'pg_temp.chk_norm()');
select pg_temp.mutar('m7b fecha sin forma real (dd/m/aa)', 'public._inv_norm_llave(text)', '|(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/[0-9]{2})', '|(0?[1-9]|[12][0-9]|3[01])/(0?[1-9]|1[0-2])/[0-9]{2})', 'pg_temp.chk_norm()');
select pg_temp.mutar('m4 la llave usa _inv_norm (sin quitar lote)', 'public._inv_llave(text,text,text,text)', 'public._inv_norm_llave(p_detalle)', 'public._inv_norm(p_detalle)', 'pg_temp.chk_norm() and public._inv_llave(null, ''1'', ''x lote 77'', ''u'') = ''d|1|x|u''');
select pg_temp.mutar_datos('m5 sin pasar las reglas (la vieja sigue, sin nuevas)',
  $$update public.inv_linea_producto set vigente = false, reemplazado_en = now() where id in (select regla_nueva from public.inv_llave_282 where tabla = 'inv_linea_producto' and regla_nueva is not null);
    update public.inv_linea_producto set vigente = true, reemplazado_en = null where id = '00000000-0000-4000-8282-00000000c001'$$,
  'pg_temp.chk_resuelve()');
select pg_temp.mutar_datos('m6 sin pasar las reglas → cambian las compras',
  $$update public.inv_linea_producto set vigente = false, reemplazado_en = now() where id in (select regla_nueva from public.inv_llave_282 where tabla = 'inv_linea_producto' and regla_nueva is not null);
    update public.inv_linea_producto set vigente = true, reemplazado_en = null where id = '00000000-0000-4000-8282-00000000c001';
    select pg_temp.como_owner($q$public.inv_compras_sincronizar('p282a')$q$)$$,
  'pg_temp.chk_costos()');

-- ── P2: volumen de prod ×3 (6 416 líneas, 710 reglas en prod el 18-dic → ~19 300 líneas) ──────────────────────────
create temp table _p2 (que text, ms numeric) on commit drop;
do $p2$
declare t0 timestamptz; n int;
begin
  t0 := clock_timestamp();
  select count(distinct public._inv_llave(x.cod, x.cab, x.det, 'unid')) into n
    from (select case when g % 3 = 0 then '' when g % 3 = 1 then '9990000000009' else 'COD-' || (g % 500) end as cod,
                 '9990000000009' as cab, 'Descripción ficticia ' || (g % 900) || ' lote ' || g || ' 01/0' || (1 + g % 9) || '/2026' as det
            from generate_series(1, 19300) g) x;
  insert into _p2 values ('llave_19300_lineas', extract(epoch from clock_timestamp() - t0) * 1000);
end $p2$;
-- sincronizar con 1 500 FE × 4 líneas = 6 000 líneas ficticias del proveedor 01 (todas código = CABYS)
do $p2b$
declare t0 timestamptz; i int;
begin
  for i in 1..1500 loop
    perform pg_temp.fe(1000 + i, 1, current_date - (i % 30), format('[["9990000000001","9990000000001","Vino ficticio %s",1,5000],["9990000000001","9990000000001","Vino ficticio %s",2,9000],["9990000000001","9990000000001","VINO FICTICIO TINTO 750ML",1,5000],["9990000000001","9990000000001","Vino Ficticio Blanco",1,4000]]', i % 40, (i + 7) % 40)::jsonb);
  end loop;
  t0 := clock_timestamp();
  perform pg_temp.como_owner($q$public.inv_compras_sincronizar('p282a')$q$);
  insert into _p2 values ('sincronizar_6000_lineas', extract(epoch from clock_timestamp() - t0) * 1000);
  t0 := clock_timestamp();
  perform pg_temp.como_owner($q$public.inv_cola('p282a')$q$);
  insert into _p2 values ('inv_cola_6000_lineas', extract(epoch from clock_timestamp() - t0) * 1000);
end $p2b$;
select pg_temp.r('C13 P2: las 3000 líneas ya decididas (tinto y blanco) entran; las de vinos nuevos no',
  (select count(*) from public.inv_movimientos m join public.fe_comprobantes c on m.fe_comprobante_id = c.id
    where c.id::text like '00000000-0000-4000-8282-00000000%' and m.estado <> 'reemplazado' and c.id::text >= '00000000-0000-4000-8282-000000001001') = 3000,
  (select count(*) from public.inv_movimientos m join public.fe_comprobantes c on m.fe_comprobante_id = c.id
    where c.id::text like '00000000-0000-4000-8282-00000000%' and m.estado <> 'reemplazado' and c.id::text >= '00000000-0000-4000-8282-000000001001')::text);

-- ── m10: vuelta atrás reactivando las filas viejas (la versión mala): las compras quedan sin vigente ──────────────
select pg_temp.mutar_datos('m10 rollback que reactiva la fila vieja',
  $$update public.inv_linea_producto set vigente = false, reemplazado_en = now() where vigente and id in (select regla_nueva from public.inv_llave_282 where resultado = 'nueva');
    update public.inv_linea_producto set vigente = true, reemplazado_en = null where id = '00000000-0000-4000-8282-00000000c001';
    create or replace function public._inv_llave(p_codigo text, p_cabys text, p_detalle text, p_unidad text) returns text language sql immutable
      set search_path = public, pg_temp as $f$ select case when nullif(btrim(coalesce(p_codigo, '')), '') is not null then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')
      else 'd|' || coalesce(nullif(btrim(coalesce(p_cabys, '')), ''), '-') || '|' || coalesce(public._inv_norm(p_detalle), '-') || '|' || coalesce(p_unidad, 's/u') end $f$;
    select pg_temp.como_owner($q$public.inv_compras_sincronizar('p282a')$q$)$$,
  'pg_temp.chk_costos()');
-- ── m11: vuelta atrás que deja la «se_queda» como está (la versión de la ronda 2): la línea «a» del 09 queda sin compra ──
create temp table _rb on commit drop as select $blq$
-- @@282RTXT@@
$blq$::text as t;
select pg_temp.mutar_datos('m11 rollback sin reemplazar la «se_queda»',
  replace((select t from _rb), $a$b.resultado = 'se_queda'$a$, 'false') || '; select pg_temp.como_owner($q$public.inv_compras_sincronizar(''p282a'')$q$)',
  'pg_temp.chk_costos()');
-- ── vuelta atrás ──────────────────────────────────────────────────────────────────────────────────────────────────
-- @@282R@@   (aquí va el cuerpo del rollback sin begin/commit)
select pg_temp.r('R1 rollback: _inv_llave es la de la 208 y no queda la 282',
  (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public._inv_llave(text,text,text,text)'::regprocedure) = '847949438b92561cd3292e7e1f3f4151'
  and to_regprocedure('public._inv_norm_llave(text)') is null and to_regclass('public.inv_llave_282') is null);
select pg_temp.r('R2 rollback: copias vigentes de las viejas (llave CABYS, mismo destino) y las nuevas reemplazadas',
  exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = 'p282a' and r.llave = 'c|9990000000001|unid'
           and r.producto_id = '00000000-0000-4000-8282-00000000b001' and r.factor = 0.75)
  and exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = 'p282a' and r.llave = 'c|9990000000002|unid' and r.cuenta_pl = 'alimentos')
  and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = 'p282a' and r.llave like 'd|9990000000001|vino ficticio t%')
and not (select vigente from public.inv_linea_producto where id = '00000000-0000-4000-8282-00000000c009')
and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = 'p282a' and r.llave = 'c|9990000000009|unid'
and r.producto_id = '00000000-0000-4000-8282-00000000b009'));
create temp table _r3 on commit drop as select pg_temp.como_owner($$public.inv_compras_sincronizar('p282a')$$) as j;
select pg_temp.r('R3 punta a punta (sync → 282 → sync → rollback → sync), con un caso «se_queda»: compras vigentes de antes = después, mismo artículo, cantidad, costo y estado',
  (select j ->> 'resultado' from _r3) = 'ok' and pg_temp.chk_costos(), (select left(j::text, 200) from _r3));
do $fin$
declare v_ok int; v_esp int; v_mal text; v_mut text; v_mut_mal int; v_p2 text;
begin
  select count(*) filter (where ok), count(*), string_agg(caso || coalesce(' [' || detalle || ']', ''), ' | ') filter (where not ok)
    into v_ok, v_esp, v_mal from _r282;
  select string_agg(mut || '=' || case when cae is null then 'ERROR' when cae then 'muerde' else 'NO muerde' end, ', '), count(*) filter (where cae is not true)
    into v_mut, v_mut_mal from _m282;
  select string_agg(que || '=' || round(ms) || 'ms', ' ') into v_p2 from _p2;
  if v_ok < v_esp or v_esp <> 20 or v_mut_mal > 0 then
    raise exception '282-FALLAN: pasaron % de % (esperados 20) · fallan: % · mutaciones: % · P2: %', v_ok, v_esp, v_mal, v_mut, v_p2;
  end if;
  raise exception '282-OK: pasaron % de % · mutaciones: % · P2: % · rollback ok', v_ok, v_esp, v_mut, v_p2;
end
$fin$;
