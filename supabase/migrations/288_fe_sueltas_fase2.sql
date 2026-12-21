-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 288 · Facturas sueltas — fase 2: deshacer desde el Cruce                               ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: SPEC-aviso-fe-sueltas-2026-12-16 (proyecto de Claude); ESTADO cola (4) «fase 2 de la 274». Sigue a la 274.
--
-- Problema (fase 1): si una factura se descartó desde «Facturas sueltas» y después alguien deshace ese descarte en otra
-- pantalla (Inventario → «🔗 Cruce de compras» → «Deshacer», o «Emisores sin proveedor» → quitar la marca «no es
-- proveedor»), la factura volvía a la lista calculada, pero su decisión en fe_aviso_suelta quedaba VIGENTE apuntando a un
-- descarte que ya no existe: sin baja, sin quién ni cuándo, y sin renglón en la bitácora. La lista lo tapaba (no la
-- mostraba en «Resueltas»), pero el registro quedaba mintiendo.
--
-- Qué hace:
--   1. _fe_aviso_suelta_cerrar_por_fuera() — disparador AFTER UPDATE en fe_cruces (descarte vigente → no vigente) y en
--      fe_emisor_destino (marca vigente → no vigente). Da de baja («deshecha») la decisión de «Facturas sueltas» que apunta a
--      ESA fila, con quién (auth.uid(), o quien la dio de baja) y cuándo, y deja un renglón «deshacer» en la bitácora con la
--      nota de dónde se hizo. Si no hay decisión que apunte a esa fila, no hace nada. No toma candados consultivos (el
--      camino del Cruce ya tiene el de fe-cruce; tomar el de fe-suelta acá invertiría el orden de fe_suelta_deshacer).
--   2. fe_suelta_deshacer (274) se reemplaza con guarda md5 (R13): da de baja su decisión ANTES de llamar a
--      fe_cruce_deshacer / fe_emisor_destino_quitar, así el disparador no encuentra nada y no hay bitácora doble.
--      Misma salida y mismos permisos.
--   3. fe_suelta_estado(fe) — lectura para el Cruce: ¿la factura está suelta hoy? (para decir «volvió a Facturas
--      sueltas» después de deshacer). Owner, contador y manager de su local (estricto); SECURITY DEFINER, sin anon.
-- NO toca: fe_conciliacion, fe_cruce_resolver, fe_cruce_deshacer, fe_emisor_destino_quitar, fe_emisor_no_es_proveedor,
-- _fe_sueltas_calc (guarda md5 de las seis: se llaman o se leen, no se cambian), sagrados, cash_movements (I5), pg_net.
-- Guarda (R13): md5 sin espacios de los cuerpos VIVOS leídos en PROD y en staging (solo lectura, 19-dic, iguales).
-- Vuelta atrás: scripts/sql/288_rollback.sql. Pruebas: scripts/sql/288_pruebas.py. PASE: docs/pases/PASE-288-fe-sueltas-fase2.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda288$
declare
  f record;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '288') then
    raise exception '288: la 288 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '274') then
    raise exception '288: falta la 274 en el ledger: se para sin tocar nada';
  end if;
  for f in select * from (values
      ('public.fe_suelta_deshacer(uuid)',                          'f723245a95944ae193a474370ba31c5a'),
      ('public._fe_sueltas_calc(text)',                            '0a1045dc498a8ecf323a0b8df7ea8931'),
      ('public.fe_conciliacion(text,integer)',                     '7d8d2d4acc86b578799a6570f55d6263'),
      ('public.fe_cruce_resolver(uuid,text,uuid,integer,text)',    '5ba72865c1aeffac1b851f3e2b763d0a'),
      ('public.fe_cruce_deshacer(uuid,text)',                      '92a2b955bc0a34dddc879b728983a39d'),
      ('public.fe_emisor_destino_quitar(text,text)',               'a4724be6f1d04418367499c184523f5a')) x(fn, md5) loop
    if to_regprocedure(f.fn) is null
       or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = to_regprocedure(f.fn)) is distinct from f.md5 then
      raise exception '288: % no es la esperada (md5 distinto o falta): se para sin tocar nada', f.fn;
    end if;
  end loop;
  if to_regclass('public.fe_aviso_suelta') is null or to_regclass('public.fe_aviso_suelta_bitacora') is null
     or to_regclass('public.fe_cruces') is null or to_regclass('public.fe_emisor_destino') is null then
    raise exception '288: falta algo de la 207/231/274: se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_aviso_suelta_cerrar_por_fuera()') is not null
     or to_regprocedure('public.fe_suelta_estado(uuid)') is not null
     or exists (select 1 from pg_trigger where tgname in ('trg_fe_cruces_cierra_suelta', 'trg_fe_emisor_destino_cierra_suelta')) then
    raise exception '288: algo de la 288 ya existe: se para sin tocar nada';
  end if;
end
$guarda288$;

-- ── 1. Deshecho en otra pantalla → la decisión de «Facturas sueltas» se da de baja con quién, cuándo y bitácora ─────
create function public._fe_aviso_suelta_cerrar_por_fuera()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := coalesce(public._fe_rol_compras(), 'sistema');
  v_nota text;
  v_ids  uuid[];
  v_por  uuid;
  a      record;
begin
  -- una consulta por tabla: fe_cruces.id es bigint y fe_emisor_destino.id es uuid
  if tg_table_name = 'fe_cruces' then
    select array_agg(x.id) into v_ids from public.fe_aviso_suelta x
     where x.vigente and x.accion = 'descartar' and x.caso = 'sin_foto' and x.ref_cruce = old.id;
    v_nota := 'Deshecho en el Cruce de compras';
    v_uid  := coalesce(v_uid, new.reemplazado_por);
  else
    select array_agg(x.id) into v_ids from public.fe_aviso_suelta x
     where x.vigente and x.accion = 'descartar' and x.caso = 'emisor' and x.ref_destino = old.id;
    v_nota := 'Marca «no es proveedor» quitada en Emisores sin proveedor';
    v_uid  := coalesce(v_uid, new.reemplazada_por);
  end if;
  if v_ids is null then
    return null;
  end if;
  for a in select x.* from public.fe_aviso_suelta x where x.id = any (v_ids) and x.vigente for update loop
    v_por := coalesce(v_uid, a.por);
    update public.fe_aviso_suelta x set vigente = false, baja = 'deshecha', deshecha_por = v_por, deshecha_en = now()
     where x.id = a.id;
    insert into public.fe_aviso_suelta_bitacora (comprobante_id, location_id, accion, caso, motivo, nota, decision_id, por, rol)
    values (a.comprobante_id, a.location_id, 'deshacer', a.caso, a.accion, v_nota, a.id, v_por, v_rol);
  end loop;
  return null;
end
$$;
revoke all on function public._fe_aviso_suelta_cerrar_por_fuera() from public, anon, authenticated;
comment on function public._fe_aviso_suelta_cerrar_por_fuera() is
  'Mig 288. Si un descarte del cruce (fe_cruces) o una marca «no es proveedor» (fe_emisor_destino) a la que apunta una decisión vigente de «Facturas sueltas» deja de estar vigente (deshecho en otra pantalla), la decisión se da de baja («deshecha») con quién y cuándo, y queda en la bitácora.';

create trigger trg_fe_cruces_cierra_suelta after update of vigente on public.fe_cruces
  for each row when (old.vigente and not new.vigente and old.decision = 'descartar')
  execute function public._fe_aviso_suelta_cerrar_por_fuera();
create trigger trg_fe_emisor_destino_cierra_suelta after update of vigente on public.fe_emisor_destino
  for each row when (old.vigente and not new.vigente)
  execute function public._fe_aviso_suelta_cerrar_por_fuera();

-- ── 2. «Deshacer» desde «Resueltas»: la decisión se da de baja ANTES de deshacer en el cruce o en la 231 ──────────────
create or replace function public.fe_suelta_deshacer(p_decision uuid)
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
  v_ir  text;   -- 288: qué deshacer afuera, DESPUÉS de dar de baja la decisión (así el disparador no la toca dos veces)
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
      v_ir := 'destino';
    else
      v_res := 'ya_no_estaba';
    end if;
  elsif a.accion = 'descartar' then
    if exists (select 1 from public.fe_cruces x where x.id = a.ref_cruce and x.vigente and x.decision = 'descartar') then
      v_ir := 'cruce';
    else
      v_res := 'ya_no_estaba';
    end if;
  end if;
  update public.fe_aviso_suelta x set vigente = false, baja = 'deshecha', deshecha_por = v_uid, deshecha_en = now() where x.id = a.id;
  insert into public.fe_aviso_suelta_bitacora (comprobante_id, location_id, accion, caso, motivo, decision_id, por, rol)
  values (a.comprobante_id, a.location_id, 'deshacer', a.caso, a.accion, a.id, v_uid, v_rol);
  if v_ir = 'destino' then
    perform public.fe_emisor_destino_quitar(a.cedula, 'Deshecho desde Facturas sueltas');
  elsif v_ir = 'cruce' then
    perform public.fe_cruce_deshacer(a.comprobante_id, 'Deshecho desde Facturas sueltas');
  end if;
  return jsonb_build_object('resultado', v_res, 'accion', a.accion);
end
$$;
revoke all on function public.fe_suelta_deshacer(uuid) from public, anon, authenticated;
grant execute on function public.fe_suelta_deshacer(uuid) to authenticated;

-- ── 3. ¿Está suelta hoy? (para el aviso del Cruce después de «Deshacer») ────────────────────────────────────────────
create function public.fe_suelta_estado(p_comprobante uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_el  text;
  v_caso text;
  v_hasta date;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  select coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) into v_el
    from public.fe_comprobantes c
    left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
   where c.id = p_comprobante;
  if not found then
    raise exception 'No existe esa factura' using errcode = '22023';
  end if;
  if v_el is null then
    return jsonb_build_object('suelta', false);
  end if;
  if not public.puede_ver_local_estricto(v_el) then
    raise exception 'Esa factura no es de tu local' using errcode = '42501';
  end if;
  select s.caso into v_caso from public._fe_sueltas_calc(v_el) s where s.comprobante_id = p_comprobante;
  if v_caso is null then
    return jsonb_build_object('suelta', false);
  end if;
  v_hasta := public._fe_suelta_pospuesta(p_comprobante);
  return jsonb_build_object('suelta', v_hasta is null, 'caso', v_caso, 'pospuesta_hasta', v_hasta);
end
$$;
revoke all on function public.fe_suelta_estado(uuid) from public, anon, authenticated;
grant execute on function public.fe_suelta_estado(uuid) to authenticated;
comment on function public.fe_suelta_estado(uuid) is
  'Mig 288. ¿La factura está hoy en «Facturas sueltas»? {suelta, caso, pospuesta_hasta}. Owner, contador y manager de su local. Solo lectura (la usa el Cruce después de «Deshacer»).';

-- ── 4. Huella ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella288$
begin
  if exists (select 1 from pg_proc p
              where p.oid in ('public._fe_aviso_suelta_cerrar_por_fuera()'::regprocedure, 'public.fe_suelta_deshacer(uuid)'::regprocedure,
                              'public.fe_suelta_estado(uuid)'::regprocedure)
                and (not p.prosecdef or p.proconfig is null or not ('search_path=public, pg_temp' = any (p.proconfig))
                     or has_function_privilege('anon', p.oid, 'execute'))) then
    raise exception '288: alguna función no es SECURITY DEFINER con search_path fijo, o anon la puede ejecutar';
  end if;
  if has_function_privilege('authenticated', 'public._fe_aviso_suelta_cerrar_por_fuera()'::regprocedure, 'execute') then
    raise exception '288: el disparador no se llama por la API';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_cruce_deshacer(uuid,text)'::regprocedure) is distinct from '92a2b955bc0a34dddc879b728983a39d'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '7d8d2d4acc86b578799a6570f55d6263' then
    raise exception '288: fe_cruce_deshacer o fe_conciliacion cambiaron (no debían tocarse)';
  end if;
end
$huella288$;

commit;
