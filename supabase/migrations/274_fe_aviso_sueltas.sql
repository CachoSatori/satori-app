-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 274 · Aviso de facturas electrónicas sueltas — fase 1 («Ver»)                          ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: SPEC-aviso-fe-sueltas-2026-12-16 (proyecto de Claude), §7 y §9 fase 1. Decisiones del dueño 16-dic: D1 una FE sin
-- foto pero ya unida a un pago no avisa · D3 arranque: solo lo emitido en los últimos 14 días (lo viejo queda en el Cruce) ·
-- D4/D5 la recomendada («Más tarde» = 3 días, sin tope, contando las veces).
--
-- Una factura SUELTA (factura, tiquete o factura de compra; nunca notas) es, según el cruce de siempre (fe_conciliacion, que
-- NO se toca) y la regla de emisores de la 231 (fe_emisores_sin_destino, que pasa a leer UNA función compartida):
--   · caso «emisor» (No conocemos al emisor): la cédula no tiene proveedor activo vinculado ni destino decidido (231 no es
--     proveedor, 217 gasto, 211 servicio; 207 otra empresa/personal ya sale «excluida» del cruce) y el cruce la deja en
--     espera_recepcion, fe_sin_recepcion o servicio_por_confirmar. Avisa apenas llega.
--   · caso «sin_foto» (Sin foto hace 3 días): con proveedor activo vinculado, el cruce la deja en espera_recepcion o
--     fe_sin_recepcion y pasaron 3 días o más desde la emisión (día CR). Si el proveedor tiene la marca vigente de la 272
--     (servicio que genera su pendiente), no avisa.
--   En los dos: sin pago unido (pago_movimiento null: D1), con local (un «otro receptor» no tiene) y emitida desde el
--   arranque (fe_ajustes.sueltas_desde = día CR en que se aplica − 14, D3). Nunca avisa: cruzadas, con pago, exacta por
--   confirmar, para revisar, notas, lectura fallida, rechazadas, descartadas ni excluidas (salen por el estado del cruce).
-- Lo abierto NO se guarda: se calcula cada vez y se cierra solo cuando el cruce la resuelve. Se guardan solo decisiones de
-- personas (fe_aviso_suelta, una vigente por factura) y su bitácora (solo inserción).
--
-- Funciones (SECURITY DEFINER, search_path fijo, rol adentro → 42501, sin permiso para anon):
--   fe_sueltas(local)            owner y contador: cualquier local; manager: el suyo (puede_ver_local_estricto). Abiertas +
--                                «Resueltas (30 días)».
--   fe_sueltas_resumen()         la tarjeta del Inicio: cuántas por local (owner, contador, manager de sus locales; un
--                                usuario sin local, nada).
--   fe_suelta_posponer(fe)       «Más tarde»: 3 días, sin tope, cuenta las veces. Los tres roles.
--   fe_suelta_descartar(fe, motivo, nota)   caso «sin_foto» → fe_cruce_resolver «descartar» (los tres roles); caso «emisor»
--                                → fe_emisor_no_es_proveedor de la 231 (SOLO owner y contador: lo valida la 231 y acá).
--   fe_suelta_deshacer(decisión) vuelve atrás «Más tarde» o «Descartar» (fe_cruce_deshacer / fe_emisor_destino_quitar).
-- Cambia: fe_emisores_sin_destino (231) se reemplaza con guarda md5 (R13) por el MISMO cuerpo, con la regla «sin destino»
-- en _fe_emisor_con_destino(cedula) (nueva) para que el aviso y la tarjeta del dueño usen UNA sola regla. Mismo resultado
-- (lo prueba la batería contra el cuerpo viejo).
-- NO toca: fe_conciliacion, fe_cruce_resolver, fe_cruce_deshacer, la 231 salvo lo dicho, 264, 266, 272, sagrados.
-- NO escribe cash_movements (I5) ni pagos: «Generar pendiente», «Unir con una foto» y «Es proveedor» son fases 2 y 3.
-- Guarda (R13): md5 sin espacios de los cuerpos VIVOS leídos en PROD y en staging (solo lectura, 16-dic, ledger 273, iguales).
-- Vuelta atrás: scripts/sql/274_rollback.sql. Pruebas: scripts/sql/274_pruebas.py. PASE: docs/pases/PASE-274-aviso-fe-sueltas.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda274$
declare
  f record;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '274') then
    raise exception '274: la 274 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '273') then
    raise exception '274: falta la 273 en el ledger: se para sin tocar nada';
  end if;
  for f in select * from (values
      ('public.fe_emisores_sin_destino(text)',                     '602cbc23c6a645d95c8dc798e625e1fd'),
      ('public.fe_conciliacion(text,integer)',                     '7d8d2d4acc86b578799a6570f55d6263'),
      ('public.fe_cruce_resolver(uuid,text,uuid,integer,text)',    '5ba72865c1aeffac1b851f3e2b763d0a'),
      ('public.fe_cruce_deshacer(uuid,text)',                      '92a2b955bc0a34dddc879b728983a39d'),
      ('public.fe_emisor_no_es_proveedor(text,text)',              'd256945ef970ffa9d558fd5b66e47abd'),
      ('public.fe_emisor_destino_quitar(text,text)',               'a4724be6f1d04418367499c184523f5a')) x(fn, md5) loop
    if to_regprocedure(f.fn) is null
       or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = to_regprocedure(f.fn)) is distinct from f.md5 then
      raise exception '274: % no es la esperada (md5 distinto o falta): se para sin tocar nada', f.fn;
    end if;
  end loop;
  if to_regprocedure('public.mis_locales_estricto()') is null or to_regprocedure('public.puede_ver_local_estricto(text)') is null
     or to_regprocedure('public._fe_rol_compras()') is null or to_regclass('public.proveedor_fe_pendiente_marca') is null
     or to_regclass('public.fe_emisor_destino') is null or to_regclass('public.fe_emisor_gasto') is null
     or to_regclass('public.fe_emisor_servicio') is null or to_regclass('public.fe_cruces') is null then
    raise exception '274: falta algo de la 207/211/217/231/244/272: se para sin tocar nada';
  end if;
  if to_regclass('public.fe_aviso_suelta') is not null or to_regclass('public.fe_aviso_suelta_bitacora') is not null
     or to_regprocedure('public._fe_emisor_con_destino(text)') is not null
     or exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'sueltas_desde') then
    raise exception '274: algo de la 274 ya existe: se para sin tocar nada';
  end if;
end
$guarda274$;

-- ── 1. Arranque (D3): solo lo emitido desde 14 días antes del día en que se aplica ─────────────────────────────────────
alter table public.fe_ajustes add column sueltas_desde date;
comment on column public.fe_ajustes.sueltas_desde is
  'Mig 274 (D3 del dueño 16-dic). El aviso de facturas sueltas mira solo lo emitido desde este día CR (= día en que se aplicó la 274 − 14). Lo anterior queda en el Cruce. Se cambia solo por SQL con la firma del dueño.';
update public.fe_ajustes set sueltas_desde = (now() at time zone 'America/Costa_Rica')::date - 14 where id;

-- ── 2. Una sola regla «el emisor tiene destino» (la de la 231) ─────────────────────────────────────────────────────
create function public._fe_emisor_con_destino(p_cedula text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = p_cedula and ep.activo)
      or exists (select 1 from public.fe_emisor_destino d where d.cedula = p_cedula and d.vigente)
      or exists (select 1 from public.fe_emisor_gasto g where g.cedula = p_cedula and g.vigente)
      or exists (select 1 from public.fe_emisor_servicio s where s.cedula = p_cedula and s.vigente)
$$;
revoke all on function public._fe_emisor_con_destino(text) from public, anon, authenticated;
comment on function public._fe_emisor_con_destino(text) is
  'Mig 274. Regla única de la 231: el emisor tiene proveedor activo vinculado o un destino vigente (no es proveedor, gasto 217, servicio 211). La usan fe_emisores_sin_destino y el aviso de facturas sueltas.';

-- Cuerpo de la 231 tal cual, salvo el CTE «sin» (marcado 274): misma salida.
create or replace function public.fe_emisores_sin_destino(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';
  end if;
  return coalesce((
    with fe as (
      select k.emisor_cedula as cedula, count(*) as n_fe, max(k.fecha_emision) as ultima,
             (array_agg(k.emisor_nombre_comercial order by k.fecha_emision desc nulls last, k.clave desc))[1] as nc,
             (array_agg(k.emisor_nombre order by k.fecha_emision desc nulls last, k.clave desc))[1] as nr
        from public.fe_comprobantes k
       where k.emisor_cedula is not null and k.estado_parseo = 'ok'
         and k.fecha_emision >= public.fe_corte_historico()
         and (p_local is null or k.location_id = p_local)
       group by k.emisor_cedula),
    sin as (
      select fe.* from fe
       where not public._fe_emisor_con_destino(fe.cedula)),   -- 274: la regla vive en UNA función
    -- proveedores activos sin cédula, con su nombre y alias normalizados UNA vez (P2)
    cand as materialized (
      select s.id, public._proveedor_norm(s.name) as n from public.suppliers s where s.is_active and s.cedula is null
      union
      select s.id, public._proveedor_norm(a) from public.suppliers s, unnest(coalesce(s.aliases, '{}')) a
       where s.is_active and s.cedula is null),
    sinn as materialized (select sin.*, public._proveedor_norm(sin.nc) as nnc, public._proveedor_norm(sin.nr) as nnr,
                                 public._emisor_decidido_a_mano(sin.cedula) as a_mano from sin),
    m as (
      select sinn.*, coalesce((select array_agg(distinct c.id order by c.id) from cand c
                                where c.n is not null and c.n in (sinn.nnc, sinn.nnr)), '{}') as ids
        from sinn)
    select jsonb_agg(jsonb_build_object(
             'cedula', m.cedula, 'nombre', coalesce(nullif(btrim(m.nc), ''), m.nr), 'razon_social', m.nr,
             'n_fe', m.n_fe, 'ultima', m.ultima,
             'sugerencia', case when m.a_mano then 'a_mano' else case cardinality(m.ids) when 0 then 'alta' when 1 then 'mismo_nombre' else 'ambiguo' end end,
             'sugerido_supplier_id', case when not m.a_mano and cardinality(m.ids) = 1 then m.ids[1] end)
           order by m.n_fe desc, m.cedula)
      from m), '[]'::jsonb);
end
$$;
revoke all on function public.fe_emisores_sin_destino(text) from public, anon, authenticated;
grant execute on function public.fe_emisores_sin_destino(text) to authenticated;

-- ── 3. Decisiones de personas (una vigente por factura) y su bitácora ──────────────────────────────────────────────
create table public.fe_aviso_suelta (
  id              uuid        primary key default gen_random_uuid(),
  comprobante_id  uuid        not null references public.fe_comprobantes (id),
  location_id     text        not null references public.locations (id),
  caso            text        not null check (caso in ('sin_foto', 'emisor')),
  accion          text        not null check (accion in ('posponer', 'descartar')),
  hasta           date,
  veces_pospuesta integer     not null default 0 check (veces_pospuesta >= 0),
  motivo          text        check (motivo is null or motivo in ('no_es_nuestra', 'otro_local', 'personal', 'repetida', 'otro')),
  nota            text        check (nota is null or length(btrim(nota)) between 3 and 300),
  cedula          text,
  por             uuid        not null,
  rol             text        not null,
  en              timestamptz not null default now(),
  vigente         boolean     not null default true,
  baja            text        check (baja is null or baja in ('deshecha', 'reemplazada')),
  deshecha_por    uuid,
  deshecha_en     timestamptz,
  ref_cruce       bigint,     -- caso sin_foto: la fila de fe_cruces que dejó fe_cruce_resolver
  ref_destino     uuid,       -- caso emisor: la fila de fe_emisor_destino (231)
  constraint fe_aviso_suelta_posponer_chk check ((accion = 'posponer') = (hasta is not null)),
  constraint fe_aviso_suelta_motivo_chk check ((accion = 'descartar') = (motivo is not null)),
  constraint fe_aviso_suelta_otro_chk check (motivo is distinct from 'otro' or nota is not null),
  constraint fe_aviso_suelta_baja_chk check (vigente = (baja is null) and (baja is null) = (deshecha_en is null))
);
create unique index fe_aviso_suelta_vigente_uq on public.fe_aviso_suelta (comprobante_id) where vigente;
create index fe_aviso_suelta_local_idx on public.fe_aviso_suelta (location_id, en);
comment on table public.fe_aviso_suelta is
  'Mig 274. Decisiones de personas sobre una factura electrónica suelta: «Más tarde» (hasta, veces_pospuesta) o «Descartar» (motivo, nota, ref). Una vigente por factura; deshacer o reemplazar deja quién y cuándo. Lo abierto no se guarda. La escriben SOLO las funciones fe_suelta_*.';

create function public._fe_aviso_suelta_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'fe_aviso_suelta: las decisiones no se borran' using errcode = '42501';
  end if;
  if old.vigente is false or new.vigente is true
     or (new.id, new.comprobante_id, new.location_id, new.caso, new.accion, new.hasta, new.veces_pospuesta, new.motivo, new.nota,
         new.cedula, new.por, new.rol, new.en, new.ref_cruce, new.ref_destino)
        is distinct from (old.id, old.comprobante_id, old.location_id, old.caso, old.accion, old.hasta, old.veces_pospuesta, old.motivo,
                          old.nota, old.cedula, old.por, old.rol, old.en, old.ref_cruce, old.ref_destino) then
    raise exception 'fe_aviso_suelta: solo se da de baja, una vez' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger trg_fe_aviso_suelta_inmutable before update or delete on public.fe_aviso_suelta
  for each row execute function public._fe_aviso_suelta_inmutable();

create table public.fe_aviso_suelta_bitacora (
  id             bigint      generated always as identity primary key,
  comprobante_id uuid        not null references public.fe_comprobantes (id),
  location_id    text        not null references public.locations (id),
  accion         text        not null check (accion in ('posponer', 'descartar', 'deshacer')),
  caso           text        not null check (caso in ('sin_foto', 'emisor')),
  motivo         text,
  nota           text,
  decision_id    uuid        references public.fe_aviso_suelta (id),
  por            uuid        not null,
  rol            text        not null,
  en             timestamptz not null default now()
);
create index fe_aviso_suelta_bitacora_fe_idx on public.fe_aviso_suelta_bitacora (comprobante_id, en);
comment on table public.fe_aviso_suelta_bitacora is
  'Mig 274. Bitácora SOLO INSERCIÓN del aviso de facturas sueltas: factura, local, acción, motivo, nota, quién, rol y cuándo.';

create function public._fe_aviso_suelta_bitacora_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'fe_aviso_suelta_bitacora: es solo inserción' using errcode = '42501';
end
$$;
create trigger trg_fe_aviso_suelta_bitacora_inmutable before update or delete on public.fe_aviso_suelta_bitacora
  for each row execute function public._fe_aviso_suelta_bitacora_inmutable();
create trigger trg_fe_aviso_suelta_bitacora_truncate before truncate on public.fe_aviso_suelta_bitacora
  for each statement execute function public._fe_aviso_suelta_bitacora_inmutable();

-- RLS: leer owner y contador todo; manager su local (estricto, R48). Nadie escribe directo (sin grants de escritura).
alter table public.fe_aviso_suelta enable row level security;
alter table public.fe_aviso_suelta_bitacora enable row level security;
create policy fe_aviso_suelta_leer on public.fe_aviso_suelta for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador')
         or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(location_id)));
create policy fe_aviso_suelta_bitacora_leer on public.fe_aviso_suelta_bitacora for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador')
         or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(location_id)));
revoke all on table public.fe_aviso_suelta, public.fe_aviso_suelta_bitacora from public, anon, authenticated;
grant select on table public.fe_aviso_suelta, public.fe_aviso_suelta_bitacora to authenticated;

-- ── 4. El cálculo (interno): sueltas de hoy, sin mirar «Más tarde» ─────────────────────────────────────────────────
-- p_local null = todos los locales que el usuario ve (estricto); si no, ese local (tiene que verlo). Lee fe_conciliacion UNA
-- vez (la misma que muestra el Cruce: 120 días o desde el arranque si es más viejo, hasta 400).
create function public._fe_sueltas_calc(p_local text)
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
revoke all on function public._fe_sueltas_calc(text) from public, anon, authenticated;

-- «Más tarde» vigente que todavía no venció (la factura no se muestra hasta `hasta`, inclusive el día anterior)
create function public._fe_suelta_pospuesta(p_comprobante uuid)
returns date
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select a.hasta from public.fe_aviso_suelta a
   where a.comprobante_id = p_comprobante and a.vigente and a.accion = 'posponer'
     and a.hasta > (now() at time zone 'America/Costa_Rica')::date
$$;
revoke all on function public._fe_suelta_pospuesta(uuid) from public, anon, authenticated;

-- ── 5. Lectura: la lista de un local ───────────────────────────────────────────────────────────────────────────────
create function public.fe_sueltas(p_local text)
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

-- ── 6. Lectura: la tarjeta del Inicio ──────────────────────────────────────────────────────────────────────────────
create function public.fe_sueltas_resumen()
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

-- ── 7. Acciones ────────────────────────────────────────────────────────────────────────────────────────────────────
-- La factura tiene que ser suelta HOY (según el cálculo) y de un local que el usuario ve (estricto). Devuelve su fila.
create function public._fe_suelta_validar(p_comprobante uuid)
returns table (comprobante_id uuid, location_id text, caso text, emisor_cedula text)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_el text;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  select coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) into v_el
    from public.fe_comprobantes c
    left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
   where c.id = p_comprobante;
  if not found then
    raise exception 'No existe esa factura' using errcode = '22023';
  end if;
  if v_el is null or not public.puede_ver_local_estricto(v_el) then
    raise exception 'Esa factura no es de tu local' using errcode = '42501';
  end if;
  return query select s.comprobante_id, s.location_id, s.caso, s.emisor_cedula
                 from public._fe_sueltas_calc(v_el) s where s.comprobante_id = p_comprobante;
  if not found then
    raise exception 'Esa factura ya no está suelta (el cruce la resolvió o ya tiene pago): recargá la lista' using errcode = '22023';
  end if;
end
$$;
revoke all on function public._fe_suelta_validar(uuid) from public, anon, authenticated;

-- «Más tarde»: la saca 3 días (sin tope; cuenta las veces que no se deshicieron)
create function public.fe_suelta_posponer(p_comprobante uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public._fe_rol_compras();
  v_uid   uuid := auth.uid();
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  s       record;
  v_hasta date;
  v_veces integer;
  v_id    uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('fe-suelta:' || coalesce(p_comprobante::text, ''), 274));
  select * into s from public._fe_suelta_validar(p_comprobante);
  v_hasta := public._fe_suelta_pospuesta(p_comprobante);
  if v_hasta is not null then
    return jsonb_build_object('resultado', 'ya_estaba', 'hasta', v_hasta);
  end if;
  select count(*) + 1 into v_veces from public.fe_aviso_suelta a
   where a.comprobante_id = p_comprobante and a.accion = 'posponer' and a.baja is distinct from 'deshecha';
  update public.fe_aviso_suelta a set vigente = false, baja = 'reemplazada', deshecha_por = v_uid, deshecha_en = now()
   where a.comprobante_id = p_comprobante and a.vigente;
  v_hasta := v_hoy + 3;
  insert into public.fe_aviso_suelta (comprobante_id, location_id, caso, accion, hasta, veces_pospuesta, cedula, por, rol)
  values (p_comprobante, s.location_id, s.caso, 'posponer', v_hasta, v_veces, s.emisor_cedula, v_uid, v_rol)
  returning id into v_id;
  insert into public.fe_aviso_suelta_bitacora (comprobante_id, location_id, accion, caso, decision_id, por, rol)
  values (p_comprobante, s.location_id, 'posponer', s.caso, v_id, v_uid, v_rol);
  return jsonb_build_object('resultado', 'pospuesta', 'hasta', v_hasta, 'veces_pospuesta', v_veces, 'decision_id', v_id);
end
$$;

-- «No es de Satori / descartar»: motivo de la lista; «Otro» con nota de 3 letras o más.
--   caso sin_foto → fe_cruce_resolver «descartar» (owner, contador, manager de su local)
--   caso emisor   → fe_emisor_no_es_proveedor de la 231 (owner y contador)
create function public.fe_suelta_descartar(p_comprobante uuid, p_motivo text, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public._fe_rol_compras();
  v_uid   uuid := auth.uid();
  v_nota  text := nullif(btrim(left(coalesce(p_nota, ''), 300)), '');
  v_texto text;
  s       record;
  r       jsonb;
  v_cruce bigint;
  v_dest  uuid;
  v_id    uuid;
begin
  if p_motivo is null or p_motivo not in ('no_es_nuestra', 'otro_local', 'personal', 'repetida', 'otro') then
    raise exception 'Elegí un motivo de la lista' using errcode = '22023';
  end if;
  if p_motivo = 'otro' and length(regexp_replace(coalesce(v_nota, ''), '[^[:alpha:]]', '', 'g')) < 3 then
    raise exception 'Con «Otro», escribí el motivo (3 letras o más)' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) < 3 then
    raise exception 'La nota tiene que tener 3 caracteres o más (o dejala vacía)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-suelta:' || coalesce(p_comprobante::text, ''), 274));
  select * into s from public._fe_suelta_validar(p_comprobante);
  v_texto := left('Facturas sueltas · ' || case p_motivo when 'no_es_nuestra' then 'No es nuestra' when 'otro_local' then 'Es de otro local'
                    when 'personal' then 'Es personal' when 'repetida' then 'Repetida' else 'Otro' end
                  || coalesce(' · ' || v_nota, ''), 500);
  if s.caso = 'emisor' then
    if v_rol not in ('owner', 'contador') then
      raise exception 'Descartar un emisor que no conocemos lo hacen el dueño o el contador' using errcode = '42501';
    end if;
    r := public.fe_emisor_no_es_proveedor(s.emisor_cedula, v_texto);
    select d.id into v_dest from public.fe_emisor_destino d where d.cedula = public._cedula_norm(s.emisor_cedula) and d.vigente;
  else
    r := public.fe_cruce_resolver(p_comprobante, 'descartar', null, 0, v_texto);
    select x.id into v_cruce from public.fe_cruces x where x.comprobante_id = p_comprobante and x.vigente and x.decision = 'descartar';
  end if;
  if v_dest is null and v_cruce is null then
    raise exception 'No se pudo descartar (el cruce no lo tomó)' using errcode = '22023';
  end if;
  update public.fe_aviso_suelta a set vigente = false, baja = 'reemplazada', deshecha_por = v_uid, deshecha_en = now()
   where a.comprobante_id = p_comprobante and a.vigente;
  insert into public.fe_aviso_suelta (comprobante_id, location_id, caso, accion, motivo, nota, cedula, por, rol, ref_cruce, ref_destino)
  values (p_comprobante, s.location_id, s.caso, 'descartar', p_motivo, v_nota, s.emisor_cedula, v_uid, v_rol, v_cruce, v_dest)
  returning id into v_id;
  insert into public.fe_aviso_suelta_bitacora (comprobante_id, location_id, accion, caso, motivo, nota, decision_id, por, rol)
  values (p_comprobante, s.location_id, 'descartar', s.caso, p_motivo, v_nota, v_id, v_uid, v_rol);
  return jsonb_build_object('resultado', 'descartada', 'caso', s.caso, 'decision_id', v_id);
end
$$;

-- «Deshacer» desde «Resueltas»: «Más tarde» vuelve a la lista; «Descartar» deshace en el cruce o quita la marca (231).
create function public.fe_suelta_deshacer(p_decision uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
  v_uid uuid := auth.uid();
  a     record;
  v_res text := 'deshecha';
begin
  if v_rol is null then
    raise exception 'Solo el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  select x.* into a from public.fe_aviso_suelta x where x.id = p_decision;
  if not found then
    raise exception 'No existe esa decisión' using errcode = '22023';
  end if;
  if not public.puede_ver_local_estricto(a.location_id) then
    raise exception 'Esa factura no es de tu local' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-suelta:' || a.comprobante_id::text, 274));
  select x.* into a from public.fe_aviso_suelta x where x.id = p_decision;   -- releída con el candado
  if not a.vigente then
    return jsonb_build_object('resultado', 'ya_estaba');
  end if;
  if a.accion = 'descartar' and a.caso = 'emisor' then
    if v_rol not in ('owner', 'contador') then
      raise exception 'Deshacer el descarte de un emisor lo hacen el dueño o el contador' using errcode = '42501';
    end if;
    if exists (select 1 from public.fe_emisor_destino d where d.id = a.ref_destino and d.vigente) then
      perform public.fe_emisor_destino_quitar(a.cedula, 'Deshecho desde Facturas sueltas');
    else
      v_res := 'ya_no_estaba';
    end if;
  elsif a.accion = 'descartar' then
    if exists (select 1 from public.fe_cruces x where x.id = a.ref_cruce and x.vigente and x.decision = 'descartar') then
      perform public.fe_cruce_deshacer(a.comprobante_id, 'Deshecho desde Facturas sueltas');
    else
      v_res := 'ya_no_estaba';
    end if;
  end if;
  update public.fe_aviso_suelta x set vigente = false, baja = 'deshecha', deshecha_por = v_uid, deshecha_en = now() where x.id = a.id;
  insert into public.fe_aviso_suelta_bitacora (comprobante_id, location_id, accion, caso, motivo, decision_id, por, rol)
  values (a.comprobante_id, a.location_id, 'deshacer', a.caso, a.accion, a.id, v_uid, v_rol);
  return jsonb_build_object('resultado', v_res, 'accion', a.accion);
end
$$;

revoke all on function public.fe_sueltas(text), public.fe_sueltas_resumen(), public.fe_suelta_posponer(uuid),
                       public.fe_suelta_descartar(uuid, text, text), public.fe_suelta_deshacer(uuid) from public, anon, authenticated;
grant execute on function public.fe_sueltas(text), public.fe_sueltas_resumen(), public.fe_suelta_posponer(uuid),
                          public.fe_suelta_descartar(uuid, text, text), public.fe_suelta_deshacer(uuid) to authenticated;
comment on function public.fe_sueltas(text) is
  'Mig 274. Facturas electrónicas sueltas de un local (caso emisor: no conocemos al emisor; caso sin_foto: con proveedor, sin foto hace 3 días) + «Resueltas (30 días)». Owner y contador cualquier local; manager el suyo. Solo lectura.';
comment on function public.fe_sueltas_resumen() is
  'Mig 274. Tarjeta del Inicio: cuántas facturas sueltas (sin las pospuestas) por local, sin foto, de un emisor que no conocemos y con más de 7 días. Solo lectura.';

-- ── 8. Huella ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella274$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('fe_sueltas', 'fe_sueltas_resumen', 'fe_suelta_posponer', 'fe_suelta_descartar',
                                                            'fe_suelta_deshacer', '_fe_sueltas_calc', '_fe_suelta_validar', '_fe_suelta_pospuesta',
                                                            '_fe_emisor_con_destino')
                and (not p.prosecdef or p.proconfig is null or not ('search_path=public, pg_temp' = any (p.proconfig))
                     or has_function_privilege('anon', p.oid, 'execute'))) then
    raise exception '274: alguna función nueva no es SECURITY DEFINER con search_path fijo, o anon la puede ejecutar';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '7d8d2d4acc86b578799a6570f55d6263' then
    raise exception '274: fe_conciliacion cambió (no debía tocarse)';
  end if;
end
$huella274$;

commit;
