-- 308 · Vuelta atrás: los cuerpos de la 274 de _fe_sueltas_calc, fe_sueltas y fe_sueltas_resumen (todas las facturas «sin foto» vuelven
-- a avisar a los 3 días, también las de proveedores marcados) y sin proveedor_sin_factura_fisica_marcar ni el disparador de la unión. La tabla queda, sin acceso, como
-- rastro de quién marcó qué. Las decisiones de «Facturas sueltas» no cambian (la 308 no las tocó). Con la 308 en el ledger de prod, va
-- como migración nueva (regla 10). Volver a aplicar la 308 después de esto anda: usa la misma tabla, con sus marcas (PASE-308).
begin;
do $guarda308r$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._fe_sueltas_calc(text)', '315683caa54577f271d7a24930280479'),
      ('public.fe_sueltas(text)', 'e01b862bc2201c2f690b96f25a907009'),
      ('public.fe_sueltas_resumen()', 'cc6aa17fb7852aa10a4fb1b7d5cfd2fd'),
      ('public.proveedor_sin_factura_fisica_marcar(uuid,boolean,integer,text)', 'e45c5b6fb69adff49ec2b0a49561fe75'),
      ('public._sin_factura_fisica_union()', '2fae3ed5aba8d064e57ef61d32071b77'),
      ('public._fe_sueltas_avisan()', 'a931b19c31673b1942ef1c459e4eae95')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '308 rollback: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end
$guarda308r$;

drop trigger trg_sin_factura_fisica_union on public.suppliers;
drop function public._sin_factura_fisica_union();
drop function public._fe_sueltas_avisan();
drop function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text);
revoke all on public.proveedor_sin_factura_fisica from public, anon, authenticated;

create or replace function public._fe_sueltas_calc(p_local text)
returns table (comprobante_id uuid, location_id text, caso text, emisor_cedula text, emisor_nombre text, consecutivo text,
               clave_fin text, fecha_emision date, moneda text, total numeric, dias integer, supplier_id uuid)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  v_desde date;
  v_locs  text[] := coalesce(public.mis_locales_estricto(), array[]::text[]);
  v_conc  jsonb;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  if p_local is not null and not (p_local = any (v_locs)) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if cardinality(v_locs) = 0 then
    return;   -- usuario sin local: no ve nada (D-G28-3)
  end if;
  v_desde := greatest(coalesce((select a.sueltas_desde from public.fe_ajustes a where a.id), v_hoy - 14), v_hoy - 400);
  v_conc := public.fe_conciliacion(p_local, least(400, greatest(120, v_hoy - v_desde)));
  return query
  with c as materialized (
    select (x ->> 'id')::uuid as id, x ->> 'tipo' as tipo, x ->> 'location_id' as loc, x ->> 'estado' as estado,
           nullif(x ->> 'emisor_cedula', '') as ced, x ->> 'emisor_nombre' as nom, x ->> 'consecutivo' as consec,
           x ->> 'clave_fin' as cf, (x ->> 'fecha_emision')::date as fem, x ->> 'moneda' as mon, (x ->> 'total')::numeric as tot,
           nullif(x ->> 'supplier_id', '')::uuid as sup, x ->> 'pago_movimiento' as pago
      from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) x
  ),
  c1 as materialized (
    select c.* from c
     where c.tipo in ('factura', 'tiquete', 'factura_compra')
       and c.loc is not null and c.loc = any (v_locs) and (p_local is null or c.loc = p_local)
       and c.fem >= v_desde
       and c.pago is null                                                        -- D1: unida a un pago no avisa
       and c.estado in ('espera_recepcion', 'fe_sin_recepcion', 'servicio_por_confirmar')
  ),
  k as materialized (
    select z.ced, public._fe_emisor_con_destino(z.ced) as con_destino from (select distinct c1.ced from c1 where c1.ced is not null) z
  )
  select c1.id, c1.loc,
         case when not k.con_destino then 'emisor' else 'sin_foto' end,
         c1.ced, c1.nom, c1.consec, c1.cf, c1.fem, c1.mon, c1.tot, (v_hoy - c1.fem)::integer, c1.sup
    from c1 join k on k.ced = c1.ced
   where (not k.con_destino)                                                     -- caso 1: apenas llega
      or (k.con_destino and c1.sup is not null                                   -- caso 2: con proveedor
          and c1.estado in ('espera_recepcion', 'fe_sin_recepcion')
          and v_hoy - c1.fem >= 3
          and not exists (select 1 from public.proveedor_fe_pendiente_marca m      -- 272: genera su pendiente
                           where m.supplier_id = c1.sup and m.vigente and m.activo));
end
$$;

create or replace function public.fe_sueltas(p_local text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
begin
  if v_rol is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  if p_local is null or not public.puede_ver_local_estricto(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  return (
    with s as materialized (select * from public._fe_sueltas_calc(p_local)),
    v as (
      select a.comprobante_id, count(*) filter (where a.accion = 'posponer' and a.baja is distinct from 'deshecha') as veces
        from public.fe_aviso_suelta a where a.comprobante_id in (select s.comprobante_id from s) group by a.comprobante_id
    ),
    abiertas as (
      select s.*, coalesce(v.veces, 0) as veces from s left join v on v.comprobante_id = s.comprobante_id
       where public._fe_suelta_pospuesta(s.comprobante_id) is null
    ),
    res as (
      select a.*, k.consecutivo as consec, right(k.clave, 10) as cf, coalesce(k.emisor_nombre, k.emisor_nombre_comercial) as nom,
             k.emisor_cedula as ced, (k.fecha_emision at time zone 'America/Costa_Rica')::date as fem, k.moneda as mon,
             k.total_comprobante as tot,
             (select p.full_name from public.profiles p where p.id = a.por) as por_nombre
        from public.fe_aviso_suelta a join public.fe_comprobantes k on k.id = a.comprobante_id
       where a.location_id = p_local and a.vigente
         and ((a.accion = 'posponer' and a.hasta > v_hoy)
              or (a.accion = 'descartar' and a.en >= now() - interval '30 days'
                  and ((a.caso = 'sin_foto' and exists (select 1 from public.fe_cruces x where x.id = a.ref_cruce and x.vigente and x.decision = 'descartar'))
                       or (a.caso = 'emisor' and exists (select 1 from public.fe_emisor_destino d where d.id = a.ref_destino and d.vigente)))))
    )
    select jsonb_build_object(
      'hoy', v_hoy, 'rol', v_rol, 'local', p_local,
      'desde', greatest(coalesce((select x.sueltas_desde from public.fe_ajustes x where x.id), v_hoy - 14), v_hoy - 400),
      'abiertas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', a.comprobante_id, 'caso', a.caso, 'emisor_nombre', a.emisor_nombre, 'emisor_cedula', a.emisor_cedula,
          'consecutivo', a.consecutivo, 'clave_fin', a.clave_fin, 'fecha_emision', a.fecha_emision, 'moneda', a.moneda,
          'total', a.total, 'dias', a.dias, 'veces_pospuesta', a.veces,
          'puede_descartar', a.caso = 'sin_foto' or v_rol in ('owner', 'contador'))
          order by a.caso desc, a.fecha_emision, a.comprobante_id) from abiertas a), '[]'::jsonb),
      'resueltas', coalesce((select jsonb_agg(jsonb_build_object(
          'decision_id', r.id, 'id', r.comprobante_id, 'caso', r.caso, 'accion', r.accion, 'hasta', r.hasta,
          'veces_pospuesta', r.veces_pospuesta, 'motivo', r.motivo, 'nota', r.nota, 'por_nombre', r.por_nombre, 'rol', r.rol, 'en', r.en,
          'emisor_nombre', r.nom, 'emisor_cedula', r.ced, 'consecutivo', r.consec, 'clave_fin', r.cf, 'fecha_emision', r.fem,
          'moneda', r.mon, 'total', r.tot,
          'puede_deshacer', not (r.accion = 'descartar' and r.caso = 'emisor') or v_rol in ('owner', 'contador'))
          order by r.en desc, r.id) from res r), '[]'::jsonb)));
end
$$;

create or replace function public.fe_sueltas_resumen()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  return (
    with s as materialized (
      select * from public._fe_sueltas_calc(null) x where public._fe_suelta_pospuesta(x.comprobante_id) is null
    ),
    l as (
      select s.location_id, count(*) as total, count(*) filter (where s.caso = 'sin_foto') as sin_foto,
             count(*) filter (where s.caso = 'emisor') as emisor, count(*) filter (where s.dias > 7) as viejas
        from s group by s.location_id
    )
    select jsonb_build_object(
      'total', coalesce(sum(l.total), 0), 'sin_foto', coalesce(sum(l.sin_foto), 0), 'emisor', coalesce(sum(l.emisor), 0),
      'viejas', coalesce(sum(l.viejas), 0),
      'locales', coalesce(jsonb_agg(jsonb_build_object('location_id', l.location_id, 'total', l.total, 'sin_foto', l.sin_foto,
                                                       'emisor', l.emisor, 'viejas', l.viejas) order by l.location_id)
                          filter (where l.location_id is not null), '[]'::jsonb))
      from l);
end
$$;

comment on function public.fe_sueltas(text) is
  'Mig 274. Facturas electrónicas sueltas de un local (caso emisor: no conocemos al emisor; caso sin_foto: con proveedor, sin foto hace 3 días) + «Resueltas (30 días)». Owner y contador cualquier local; manager el suyo. Solo lectura.';
comment on function public.fe_sueltas_resumen() is
  'Mig 274. Tarjeta del Inicio: cuántas facturas sueltas (sin las pospuestas) por local, sin foto, de un emisor que no conocemos y con más de 7 días. Solo lectura.';
commit;
