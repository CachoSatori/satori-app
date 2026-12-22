-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 307 · Proveedor «sin factura física»: Facturas sueltas espera el pago, no la foto      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Pedido del dueño (22-dic, en el hilo de Facturas sueltas): hay proveedores que
--   casi nunca traen factura física (una ferretería a crédito que se paga por transferencia cada ~20 días, cuando llegamos al
--   límite; un comercio que se paga con tarjeta de crédito y no da comprobante). Sus facturas electrónicas caían en
--   «Facturas sueltas · Sin foto, 3 días o más» aunque nunca van a tener foto. «Que el aviso no las cuente como sin foto y
--   avise solo si pasan X días sin pago unido.»
--
-- QUÉ HACE
--   1. proveedor_sin_factura_fisica: la marca por proveedor, como bitácora (una fila por cambio; la vigente manda), con los
--      días de espera (7 a 90; 30 si no se dice). RLS: leen owner, manager, cajero y contador; nadie escribe directo.
--   2. proveedor_sin_factura_fisica_marcar(proveedor, activo, dias, nota): SOLO owner (como la marca de la 272). Cada cambio
--      deja una línea en suppliers_bitacora (columna sin_factura_fisica).
--   3. _fe_sueltas_calc (274) se reemplaza con guarda md5 (R13): una factura de un proveedor MARCADO no entra como «sin foto»
--      a los 3 días sino recién cuando pasaron los días de la marca desde la emisión, siempre sin pago unido (D1 de la 274:
--      con pago unido nunca avisa). Mismo caso («sin_foto»), así «Más tarde», «Descartar» y «Deshacer» siguen iguales y las
--      tablas de decisiones no cambian. Sin marca, todo igual que hoy.
--   4. fe_sueltas (274) se reemplaza con guarda md5: cada fila abierta suma «sin_papel» (true si el proveedor tiene la marca)
--      y «dias_aviso» (los días de la marca; null sin marca). Lo demás, igual.
--   5. fe_sueltas_resumen (274) se reemplaza con guarda md5: «sin_foto» cuenta solo las de proveedores SIN marca y suma
--      «sin_pago» (las de proveedores marcados). «viejas» (número en rojo): una con marca cuenta si pasó una semana más que
--      sus días de espera. «total» y «emisor», igual. Una app vieja sigue andando (lee total, sin_foto y emisor).
-- NO toca: fe_conciliacion, la 272 (su exclusión sigue), _fe_suelta_validar, fe_suelta_posponer, fe_suelta_descartar,
--   fe_suelta_deshacer, fe_suelta_estado, el disparador de la 288, las tablas de decisiones, sagrados, cash_movements (I5),
--   pg_net. Guarda (R13): md5 sin espacios de los cuerpos VIVOS leídos en PROD y en staging (solo lectura, 22-dic, iguales).
-- Vuelta atrás: scripts/sql/307_rollback.sql. Pruebas: scripts/sql/307_pruebas.py. PASE: docs/pases/PASE-307-proveedor-sin-factura-fisica.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda307$
declare
  f record;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '307') then
    raise exception '307: la 307 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '288') then
    raise exception '307: falta la 288 en el ledger: se para sin tocar nada';
  end if;
  for f in select * from (values
      ('public._fe_sueltas_calc(text)',  '0a1045dc498a8ecf323a0b8df7ea8931'),
      ('public.fe_sueltas(text)',        '350c50a28f288b91921883fcc079f3dc'),
      ('public.fe_sueltas_resumen()',    '71a668651dd096b67fa21a9e426c1aa4'),
      ('public.fe_conciliacion(text,integer)', '7d8d2d4acc86b578799a6570f55d6263')) x(fn, md5) loop
    if to_regprocedure(f.fn) is null
       or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = to_regprocedure(f.fn)) is distinct from f.md5 then
      raise exception '307: % no es la esperada (md5 distinto o falta): se para sin tocar nada', f.fn;
    end if;
  end loop;
  if to_regclass('public.suppliers_bitacora') is null or to_regclass('public.proveedor_fe_pendiente_marca') is null then
    raise exception '307: falta algo de la 215/272: se para sin tocar nada';
  end if;
  if to_regclass('public.proveedor_sin_factura_fisica') is not null
     or to_regprocedure('public.proveedor_sin_factura_fisica_marcar(uuid,boolean,integer,text)') is not null then
    raise exception '307: ya existen la tabla o la función de la 307: se para sin tocar nada';
  end if;
end
$guarda307$;

-- ── 1. La marca del proveedor (bitácora: una fila por cambio) ───────────────────────────────────────────────────────
create table public.proveedor_sin_factura_fisica (
  id             bigint generated always as identity primary key,
  supplier_id    uuid not null references public.suppliers (id) on delete cascade,
  activo         boolean not null,
  dias           integer not null default 30 check (dias between 7 and 90),
  desde          timestamptz not null default now(),
  por            uuid not null references public.profiles (id),
  rol            text not null,
  nota           text check (nota is null or length(nota) <= 500),
  vigente        boolean not null default true,
  reemplazada_en timestamptz,
  constraint proveedor_sin_factura_fisica_vigente_chk check (vigente = (reemplazada_en is null))
);
create unique index proveedor_sin_factura_fisica_vigente_uq on public.proveedor_sin_factura_fisica (supplier_id) where vigente;
alter table public.proveedor_sin_factura_fisica enable row level security;
revoke all on public.proveedor_sin_factura_fisica from public, anon, authenticated;
grant select on public.proveedor_sin_factura_fisica to authenticated;
create policy proveedor_sin_factura_fisica_leer on public.proveedor_sin_factura_fisica for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'manager', 'cajero', 'contador'));
comment on table public.proveedor_sin_factura_fisica is
  'Mig 307. Marca «Se paga sin factura física» por proveedor: una fila por cambio (la vigente manda; activo = puesta). Facturas sueltas no pide foto de sus facturas: avisa si pasan «dias» desde la emisión sin pago unido. Solo la escribe proveedor_sin_factura_fisica_marcar (owner).';

-- ── 2. Poner o sacar la marca (solo owner) ──────────────────────────────────────────────────────────────────────────
create function public.proveedor_sin_factura_fisica_marcar(p_supplier uuid, p_activo boolean, p_dias integer default 30,
                                                           p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := (select public.get_my_role())::text;
  v_s    public.suppliers%rowtype;
  v_ant  public.proveedor_sin_factura_fisica%rowtype;
  v_dias integer := coalesce(p_dias, 30);
  v_id   bigint;
  v_desde timestamptz;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'SOLO_DUENO: la marca «se paga sin factura física» la pone o la saca el dueño' using errcode = '42501';
  end if;
  if p_supplier is null or p_activo is null then
    raise exception 'proveedor_sin_factura_fisica_marcar: faltan datos' using errcode = '22023';
  end if;
  if v_dias not between 7 and 90 then
    raise exception 'DIAS_INVALIDOS: los días de espera van de 7 a 90' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sin-factura-fisica:' || p_supplier::text, 307));
  select * into v_s from public.suppliers s where s.id = p_supplier;
  if not found then
    raise exception 'No existe ese proveedor' using errcode = '22023';
  end if;
  if p_activo and (not v_s.is_active or v_s.fusionado_en is not null) then
    raise exception 'PROVEEDOR_INACTIVO: ese proveedor está dado de baja o unido a otro' using errcode = '22023';
  end if;
  select * into v_ant from public.proveedor_sin_factura_fisica m where m.supplier_id = p_supplier and m.vigente;
  if found and v_ant.activo = p_activo and (not p_activo or v_ant.dias = v_dias) then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', p_activo, 'dias', case when p_activo then v_ant.dias end, 'desde', v_ant.desde);
  end if;
  if not found and not p_activo then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', false, 'dias', null, 'desde', null);
  end if;
  update public.proveedor_sin_factura_fisica m set vigente = false, reemplazada_en = now()
   where m.supplier_id = p_supplier and m.vigente;
  insert into public.proveedor_sin_factura_fisica (supplier_id, activo, dias, por, rol, nota)
  values (p_supplier, p_activo, case when p_activo then v_dias else coalesce(v_ant.dias, 30) end, v_uid, v_rol, nullif(btrim(left(p_nota, 500)), ''))
  returning id, desde into v_id, v_desde;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (p_supplier, v_s.name, 'cambio', 'sin_factura_fisica',
          case when v_ant.id is not null and v_ant.activo then 'si · ' || v_ant.dias || ' días' else 'no' end,
          case when p_activo then 'si · ' || v_dias || ' días' else 'no' end, v_uid, v_rol);
  return jsonb_build_object('resultado', case when not p_activo then 'desmarcado' when v_ant.id is not null and v_ant.activo then 'cambiado' else 'marcado' end,
                            'activo', p_activo, 'dias', case when p_activo then v_dias end, 'desde', v_desde, 'id', v_id);
end;
$function$;
revoke all on function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text) to authenticated;
comment on function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text) is
  'Mig 307. Pone (activo true, con los días de espera: 7 a 90) o saca la marca «Se paga sin factura física» de un proveedor. Solo owner. Deja la fila vieja como no vigente y una línea en suppliers_bitacora (columna sin_factura_fisica). Vale para todas sus facturas, también las ya llegadas.';

-- ── 3. El cálculo: con la marca, espera los días de la marca (sin pago unido) en lugar de 3 ─────────────────────────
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
  ),
  sp as materialized (                                                          -- 307: «se paga sin factura física»
    select m.supplier_id, m.dias from public.proveedor_sin_factura_fisica m where m.vigente and m.activo
  )
  select c1.id, c1.loc,
         case when not k.con_destino then 'emisor' else 'sin_foto' end,
         c1.ced, c1.nom, c1.consec, c1.cf, c1.fem, c1.mon, c1.tot, (v_hoy - c1.fem)::integer, c1.sup
    from c1 join k on k.ced = c1.ced
    left join sp on sp.supplier_id = c1.sup
   where (not k.con_destino)                                                     -- caso 1: apenas llega
      or (k.con_destino and c1.sup is not null                                   -- caso 2: con proveedor
          and c1.estado in ('espera_recepcion', 'fe_sin_recepcion')
          and v_hoy - c1.fem >= coalesce(sp.dias, 3)                             -- 307: con la marca, sus días (sin pago unido)
          and not exists (select 1 from public.proveedor_fe_pendiente_marca m      -- 272: genera su pendiente
                           where m.supplier_id = c1.sup and m.vigente and m.activo));
end
$$;

-- ── 4. La lista de un local: cada fila dice si el proveedor tiene la marca ───────────────────────────────────────────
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
      select s.*, coalesce(v.veces, 0) as veces, sp.dias as dias_aviso                -- 307: la marca del proveedor
        from s left join v on v.comprobante_id = s.comprobante_id
        left join public.proveedor_sin_factura_fisica sp on s.caso = 'sin_foto' and sp.supplier_id = s.supplier_id and sp.vigente and sp.activo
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
          'sin_papel', a.dias_aviso is not null, 'dias_aviso', a.dias_aviso,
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

-- ── 5. La tarjeta del Inicio: «sin_pago» aparte ──────────────────────────────────────────────────────────────────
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
    with s0 as materialized (
      select * from public._fe_sueltas_calc(null) x where public._fe_suelta_pospuesta(x.comprobante_id) is null
    ),
    s as (                                                                       -- 307: la marca del proveedor
      select s0.*, sp.dias as dias_aviso from s0
        left join public.proveedor_sin_factura_fisica sp on s0.caso = 'sin_foto' and sp.supplier_id = s0.supplier_id and sp.vigente and sp.activo
    ),
    l as (
      select s.location_id, count(*) as total, count(*) filter (where s.caso = 'sin_foto' and s.dias_aviso is null) as sin_foto,
             count(*) filter (where s.dias_aviso is not null) as sin_pago,
             count(*) filter (where s.caso = 'emisor') as emisor, count(*) filter (where s.dias > coalesce(s.dias_aviso, 0) + 7) as viejas
        from s group by s.location_id
    )
    select jsonb_build_object(
      'total', coalesce(sum(l.total), 0), 'sin_foto', coalesce(sum(l.sin_foto), 0), 'sin_pago', coalesce(sum(l.sin_pago), 0),
      'emisor', coalesce(sum(l.emisor), 0), 'viejas', coalesce(sum(l.viejas), 0),
      'locales', coalesce(jsonb_agg(jsonb_build_object('location_id', l.location_id, 'total', l.total, 'sin_foto', l.sin_foto,
                                                       'sin_pago', l.sin_pago, 'emisor', l.emisor, 'viejas', l.viejas) order by l.location_id)
                          filter (where l.location_id is not null), '[]'::jsonb))
      from l);
end
$$;

comment on function public.fe_sueltas(text) is
  'Mig 274 (307: cada abierta dice sin_papel y dias_aviso). Facturas electrónicas sueltas de un local (caso emisor: no conocemos al emisor; caso sin_foto: con proveedor, sin foto hace 3 días, o sin pago unido pasados los días de la marca «sin factura física» de la 307) + «Resueltas (30 días)». Owner y contador cualquier local; manager el suyo. Solo lectura.';
comment on function public.fe_sueltas_resumen() is
  'Mig 274 (307: sin_pago aparte). Tarjeta del Inicio: cuántas facturas sueltas (sin las pospuestas) por local: sin foto, sin pago (proveedores «sin factura física»), de un emisor que no conocemos y viejas (más de 7 días; con la marca, 7 días más que su espera). Solo lectura.';

-- ── 6. Huella ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella307$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('fe_sueltas', 'fe_sueltas_resumen', '_fe_sueltas_calc', 'proveedor_sin_factura_fisica_marcar')
                and (not p.prosecdef or p.proconfig is null or not ('search_path=public, pg_temp' = any (p.proconfig))
                     or has_function_privilege('anon', p.oid, 'execute'))) then
    raise exception '307: alguna función no es SECURITY DEFINER con search_path fijo, o anon la puede ejecutar';
  end if;
  if has_function_privilege('authenticated', 'public._fe_sueltas_calc(text)', 'execute') then
    raise exception '307: _fe_sueltas_calc quedó ejecutable por authenticated';
  end if;
  if not has_function_privilege('authenticated', 'public.fe_sueltas(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.fe_sueltas_resumen()', 'execute') then
    raise exception '307: fe_sueltas o fe_sueltas_resumen perdieron el grant a authenticated';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '7d8d2d4acc86b578799a6570f55d6263' then
    raise exception '307: fe_conciliacion cambió (no debía tocarse)';
  end if;
end
$huella307$;

commit;
