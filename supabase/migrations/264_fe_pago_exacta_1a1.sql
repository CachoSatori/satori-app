-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 264 · Pago ↔ FE exacta 1 a 1: la pareja exacta gana sobre «varias combinaciones»    ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Síntoma (Caja → Pendientes, 14-dic): pagos de un proveedor que deja PROFORMA (no factura) en la foto mostraban «Varias
-- combinaciones de facturas electrónicas calzan con este pago», aunque cada pago tenía UNA FE del mismo emisor con el
-- mismo total (±₡1) a 0–2 días. Causa (dos piezas):
--   (a) fe_conciliacion (CTE d1, 216/260) arma recepciones SOLO con fotos tipo «factura»: la proforma del pago no es
--       recepción, así que el pago queda sin cruce aunque tenga foto (D2 del 8-dic, «proformas entran al cruce», sigue sin
--       hacerse: no se toca acá);
--   (b) sin recepción, la pantalla prueba «este pago cubre N facturas» (sugerirPagoAgrupado, 207): toma TODAS las FE
--       libres del proveedor y local (sin ventana de fechas) y solo combinaciones de 2 o más. Con más de 14 libres (ese
--       proveedor tenía 76: las FE de pagos sin recepción nunca se marcan pagadas) contesta «varias» sin probar nada. La
--       pareja 1 a 1 nunca se miraba.
-- Arreglo mínimo (esta migración + la pantalla): una pareja EXACTA 1 a 1 pago ↔ FE (D2: mismo emisor —el proveedor del
-- pago es el vinculado al emisor—, mismo local y moneda, total ±₡1 o ±0,01, a 7 días o menos) se ofrece ANTES que las
-- combinaciones, con un toque («Calza con su factura electrónica · Confirmar»). Asignación determinista sin reutilizar FE
-- ni pago: el más cercano en días primero, después la menor diferencia, el pago más viejo y los ids. Si una FE tiene DOS
-- O MÁS pagos libres a la misma distancia (pagos iguales: el desempate no sería por fecha), no se ofrece pareja: «empate»
-- («Hay N pagos iguales para esta factura: revisá si uno está repetido», verificador del #542).
--   · _fe_pago_exactas(local, cruce) interna: los pares (lee fe_conciliacion(local, 120), la misma verdad que la pantalla).
--   · fe_pago_exactas(local, con_cruce): owner, contador y manager (el suyo) → { pares: [...], cruce? }. Con con_cruce
--     devuelve también el cruce, para que Pendientes lo lea una sola vez (P2: fe_conciliacion ~305 ms en prod).
--   · fe_pago_exacta_confirmar(movimiento): une el pago con SU pareja «exacta» (fe_pago_grupos, una fila, origen
--     'exacta_264'); un «empate» no se confirma.
--     Se deshace con fe_pago_grupo_deshacer (207), como un grupo.
--   · fe_pago_grupos.origen admite 'exacta_264'.
-- NO cambia: fe_conciliacion, fe_pago_grupo_confirmar (sigue pidiendo 2 a 20), montos, estados de pago, cash_movements
-- (I5: nada de acá los escribe), documents, fe_cruces, sagrados ni el corte. Sin pg_net. No hay cruce automático: el
-- interruptor cruce_exacta_auto (216) está apagado y «solas» queda a firma del dueño.
-- Guarda (R13): md5 sin espacios de fe_conciliacion (de su salida dependen los pares), fe_pago_grupo_deshacer y la guarda
-- del trigger de la 211, leídos en PROD y en staging (solo lectura, 14-dic, ledger 263): iguales; y que la 264 no esté en
-- el ledger. Ninguna función existente se reemplaza. Vuelta atrás: scripts/sql/264_rollback.sql. Pruebas: scripts/sql/264_pruebas.py --armar.
-- PASE: docs/pases/PASE-264-pago-exacta-1a1.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda264$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '5f3756776e1fb7224cb1a120dc608e17' then
    raise exception '264: public.fe_conciliacion no es la esperada (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_pago_grupo_deshacer(uuid,text)'::regprocedure) is distinct from '29cb4a739aff1bbb27e4a7da16591da8' then
    raise exception '264: public.fe_pago_grupo_deshacer no es la esperada (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public._fe_pago_grupo_candidato_guarda()'::regprocedure) is distinct from '2ecf2d92654c1d007e39e5e9b8d516cb' then
    raise exception '264: public._fe_pago_grupo_candidato_guarda no es la esperada (md5 distinto): se para sin tocar nada';
  end if;
  if (select pg_get_constraintdef(c.oid) from pg_constraint c
       where c.conrelid = 'public.fe_pago_grupos'::regclass and c.conname = 'fe_pago_grupos_origen_chk')
     is distinct from 'CHECK (((origen IS NULL) OR (origen = ''candidato_211''::text)))' then
    raise exception '264: fe_pago_grupos_origen_chk no es el de la 211: se para sin tocar nada';
  end if;
  if to_regprocedure('public.fe_pago_exactas(text,boolean)') is not null
     or to_regprocedure('public._fe_pago_exactas(text,jsonb)') is not null
     or to_regprocedure('public.fe_pago_exacta_confirmar(uuid)') is not null then
    raise exception '264: ya existen funciones de la 264: se para sin tocar nada';
  end if;
  -- ledger: la 264 no puede estar ya aplicada (Branching la anota DESPUÉS de correrla)
  if exists (select 1 from supabase_migrations.schema_migrations where version = '264') then
    raise exception '264: la 264 ya está en el ledger: se para sin tocar nada';
  end if;
end
$guarda264$;

-- ── 1. origen 'exacta_264' ──────────────────────────────────────────────────────────────────────────────────────────
alter table public.fe_pago_grupos drop constraint fe_pago_grupos_origen_chk;
alter table public.fe_pago_grupos add constraint fe_pago_grupos_origen_chk
  check (origen is null or origen in ('candidato_211', 'exacta_264'));

-- ── 2. _fe_pago_exactas: pares exactos 1 a 1, asignación determinista ─────────────────────────────────────────────────
-- FE libres = las que la pantalla ofrece para agrupar (sugerirPagoAgrupado): factura, tiquete o factura de compra, con
-- proveedor vinculado, sin pago (pago_via null), en conciliada / espera_recepcion / fe_sin_recepcion / montos_distintos
-- y esperado > 0. Pagos = egresos no rechazados con proveedor, sin grupo vigente y que NO son el pago de ninguna
-- recepción del cruce (si tienen foto factura, manda el cruce por la foto). Fecha del pago = día CR del registro (la de
-- la 211); ventana de 130 días contada en fecha CR.
-- Se recorre por (FE, días): primero la distancia en días más chica, después la menor diferencia, el pago más viejo y los
-- ids. Si para esa FE hay UN solo pago libre a esa distancia → «exacta». Si hay DOS O MÁS pagos libres a la MISMA
-- distancia (pagos iguales del mismo proveedor: el desempate no sería por fecha) → «empate»: no se ofrece pareja, la FE y
-- esos pagos quedan tomados («Hay N pagos iguales para esta factura: revisá si uno está repetido»).
-- p_conc: el cruce ya leído (fe_pago_exactas lo pasa para no leerlo dos veces); null = se lee acá.
-- Interna: la llaman fe_pago_exactas y fe_pago_exacta_confirmar (que validan el rol).
create function public._fe_pago_exactas(p_local text, p_conc jsonb default null)
returns table (movimiento uuid, comprobante uuid, location_id text, moneda text, monto numeric, esperado numeric,
               dias integer, fecha_pago date, fecha_fe date, tipo text, n_pagos integer)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_conc  jsonb := coalesce(p_conc, public.fe_conciliacion(p_local, 120));
  v_desde timestamptz := (((now() at time zone 'America/Costa_Rica')::date - 130)::timestamp) at time zone 'America/Costa_Rica';
  v_movs  uuid[] := array[]::uuid[];
  v_fes   uuid[] := array[]::uuid[];
  v_libres uuid[];
  r       record;
  i       integer;
begin
  for r in
    with f as (
      select (e ->> 'id')::uuid as id, (e ->> 'supplier_id')::uuid as sup, e ->> 'location_id' as loc, e ->> 'moneda' as mon,
             (e ->> 'esperado')::numeric as esp, (e ->> 'fecha_emision')::date as fem
        from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) e
       where e ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and e ->> 'pago_via' is null
         and e ->> 'estado' in ('conciliada', 'espera_recepcion', 'fe_sin_recepcion', 'montos_distintos')
         and e ->> 'supplier_id' is not null and (e ->> 'esperado')::numeric > 0 and e ->> 'fecha_emision' is not null
    ),
    rm as (
      select distinct (x ->> 'movimiento')::uuid as mov
        from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) x
       where x ->> 'movimiento' is not null
    ),
    p as (
      select m.id, m.supplier_id as sup, m.location_id as loc, m.amount_crc, m.amount_usd, m.created_at,
             (m.created_at at time zone 'America/Costa_Rica')::date as fp
        from public.cash_movements m
       where m.status is distinct from 'rechazado' and m.supplier_id is not null
         and m.movement_type::text in ('egreso_mercaderia', 'egreso_operativo')
         and m.location_id in (select f.loc from f)
         and m.created_at >= v_desde
         and not exists (select 1 from rm where rm.mov = m.id)
         and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id)
    ),
    par as (
      select p.id as mov, f.id as cid, f.loc, f.mon, f.esp, f.fem, p.fp, p.created_at,
             abs(case when f.mon = 'USD' then p.amount_usd else p.amount_crc end) as monto,
             abs(p.fp - f.fem) as d,
             abs(abs(case when f.mon = 'USD' then p.amount_usd else p.amount_crc end) - f.esp) as dif
        from p
        join f on f.sup = p.sup and f.loc = p.loc
       where abs(p.fp - f.fem) <= 7
         and abs(abs(case when f.mon = 'USD' then p.amount_usd else p.amount_crc end) - f.esp)
             <= case when f.mon = 'CRC' then 1 else 0.01 end
    )
    select par.cid, par.d, par.loc, par.mon, par.esp, par.fem,
           array_agg(par.mov order by par.dif, par.created_at, par.mov) as movs,
           array_agg(par.monto order by par.dif, par.created_at, par.mov) as montos,
           array_agg(par.fp order by par.dif, par.created_at, par.mov) as fps
      from par
     group by par.cid, par.d, par.loc, par.mon, par.esp, par.fem
     order by par.d, min(par.dif), min(par.created_at), min(par.mov::text), par.fem, par.cid
  loop
    if r.cid = any (v_fes) then
      continue;
    end if;
    -- los pagos de este grupo (misma FE, misma distancia) que siguen libres
    v_libres := array(select x from unnest(r.movs) x where not (x = any (v_movs)));
    if coalesce(array_length(v_libres, 1), 0) = 0 then
      continue;
    end if;
    v_fes := v_fes || r.cid;
    v_movs := v_movs || v_libres;
    for i in 1 .. array_length(r.movs, 1) loop
      if r.movs[i] = any (v_libres) then
        movimiento := r.movs[i]; comprobante := r.cid; location_id := r.loc; moneda := r.mon; monto := r.montos[i];
        esperado := r.esp; dias := r.d; fecha_pago := r.fps[i]; fecha_fe := r.fem;
        n_pagos := array_length(v_libres, 1);
        tipo := case when n_pagos = 1 then 'exacta' else 'empate' end;
        return next;
      end if;
    end loop;
  end loop;
end;
$function$;
revoke all on function public._fe_pago_exactas(text, jsonb) from public, anon, authenticated;
comment on function public._fe_pago_exactas(text, jsonb) is
  'Mig 264. Pares exactos 1 a 1 pago ↔ FE (mismo proveedor vinculado al emisor, local y moneda; total ±₡1 / ±0,01; ≤ 7 días; pagos de los últimos 130 días CR) sin reutilizar pago ni FE: la distancia en días más chica, la menor diferencia, el pago más viejo y los ids. Dos o más pagos libres a la MISMA distancia de una FE → tipo empate (no se ofrece pareja). Lee fe_conciliacion(local, 120) o p_conc. Interna, solo lectura.';

-- ── 3. fe_pago_exactas: lo que lee Caja → Pendientes ───────────────────────────────────────────────────────────────────
-- p_con_cruce = true: devuelve también el cruce leído (la misma salida de fe_conciliacion(local, 120)) para que la pantalla
-- lea el cruce UNA vez (P2: ~305 ms en prod) en lugar de pedirlo aparte.
create function public.fe_pago_exactas(p_local text default null, p_con_cruce boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_conc jsonb;
  v_res  jsonb;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 120);
  v_res := jsonb_build_object('pares', coalesce((
    select jsonb_agg(jsonb_build_object('movimiento', x.movimiento, 'comprobante', x.comprobante, 'location_id', x.location_id,
                                        'moneda', x.moneda, 'monto', x.monto, 'esperado', x.esperado, 'dias', x.dias,
                                        'fecha_pago', x.fecha_pago, 'fecha_fe', x.fecha_fe, 'tipo', x.tipo, 'n_pagos', x.n_pagos)
                     order by x.fecha_pago, x.movimiento)
      from public._fe_pago_exactas(p_local, v_conc) x), '[]'::jsonb));
  if coalesce(p_con_cruce, false) then
    v_res := v_res || jsonb_build_object('cruce', v_conc);
  end if;
  return v_res;
end;
$function$;
revoke all on function public.fe_pago_exactas(text, boolean) from public, anon, authenticated;
grant execute on function public.fe_pago_exactas(text, boolean) to authenticated;
comment on function public.fe_pago_exactas(text, boolean) is
  'Mig 264. { pares: [ { movimiento, comprobante, location_id, moneda, monto, esperado, dias, fecha_pago, fecha_fe, tipo (exacta | empate), n_pagos } ], cruce? }: la pareja exacta 1 a 1 de cada pago sin cruce (ver _fe_pago_exactas); con p_con_cruce, también el cruce (fe_conciliacion(local, 120)) para no leerlo dos veces. Owner, contador y manager de su local. Solo lectura.';

-- ── 4. fe_pago_exacta_confirmar: un toque ─────────────────────────────────────────────────────────────────────────────
create function public.fe_pago_exacta_confirmar(p_movimiento uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_m   public.cash_movements%rowtype;
  v_par record;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman el cruce de un pago' using errcode = '42501';
  end if;
  if p_movimiento is null then
    raise exception 'fe_pago_exacta_confirmar: falta el pago' using errcode = '22023';
  end if;
  -- mismo candado que fe_pago_grupo_confirmar (207) y fe_servicio_pago_decidir (211)
  perform pg_advisory_xact_lock(hashtextextended('fe-pago:' || p_movimiento::text, 207));
  select m.* into v_m from public.cash_movements m where m.id = p_movimiento;
  if not found then
    raise exception 'fe_pago_exacta_confirmar: no existe ese pago' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_m.location_id) then
    raise exception 'Ese pago no es de tu local' using errcode = '42501';
  end if;
  select * into v_par from public._fe_pago_exactas(v_m.location_id) x where x.movimiento = p_movimiento and x.tipo = 'exacta';
  if not found then
    raise exception 'Ese pago ya no tiene una factura electrónica exacta (ya se unió, cambió, hay otro pago igual o hay que revisarlo a mano)' using errcode = '22023';
  end if;
  -- la FE no puede quedar en dos pagos (dos confirmaciones a la vez de pagos distintos)
  perform pg_advisory_xact_lock(hashtextextended('fe-comp:' || v_par.comprobante::text, 264));
  if exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = v_par.comprobante) then
    raise exception 'Esa factura ya está en otro pago' using errcode = '22023';
  end if;
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
  values (p_movimiento, v_par.comprobante, v_m.location_id, v_uid, v_rol, 'Pareja exacta 1 a 1 (mig 264)', 'exacta_264');
  return jsonb_build_object('resultado', 'confirmado', 'n', 1, 'comprobante', v_par.comprobante,
                            'suma', v_par.esperado, 'diferencia', v_par.monto - v_par.esperado);
end;
$function$;
revoke all on function public.fe_pago_exacta_confirmar(uuid) from public, anon, authenticated;
grant execute on function public.fe_pago_exacta_confirmar(uuid) to authenticated;
comment on function public.fe_pago_exacta_confirmar(uuid) is
  'Mig 264. Une el pago con SU pareja exacta 1 a 1 (la de _fe_pago_exactas, recalculada adentro): una fila de fe_pago_grupos con origen exacta_264. No cambia el pago (ni monto ni estado). Se deshace con fe_pago_grupo_deshacer. Owner, contador y manager de su local.';

-- ── 5. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella264$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '5f3756776e1fb7224cb1a120dc608e17'
     or to_regprocedure('public._fe_pago_exactas(text,jsonb)') is null
     or to_regprocedure('public.fe_pago_exactas(text,boolean)') is null
     or to_regprocedure('public.fe_pago_exacta_confirmar(uuid)') is null
     or has_function_privilege('anon', 'public.fe_pago_exactas(text,boolean)', 'execute')
     or has_function_privilege('authenticated', 'public._fe_pago_exactas(text,jsonb)', 'execute') then
    raise exception '264: no quedó como se esperaba';
  end if;
end
$huella264$;

commit;
