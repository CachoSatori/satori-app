-- 288 · Vuelta atrás de Facturas sueltas fase 2 (deshacer desde el Cruce).
-- Sin plata ni esquema de datos: saca los dos disparadores, _fe_aviso_suelta_cerrar_por_fuera y fe_suelta_estado, y deja
-- fe_suelta_deshacer con el cuerpo EXACTO de la 274 (guarda: el vivo tiene que ser el de la 288). Las decisiones que el
-- disparador ya dio de baja («deshecha», con su renglón en la bitácora) se quedan así: eran descartes que de verdad se
-- deshicieron en otra pantalla.
-- Con la 288 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10); este archivo no toca el ledger.
-- En STAGING, después de correrlo, la fila del ledger se saca a mano (solo staging):
--   delete from supabase_migrations.schema_migrations where version = '288';
begin;
do $guarda288r$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_suelta_deshacer(uuid)'::regprocedure) is distinct from '182aa2fe389851a134d81adc5114c56b' then
    raise exception '288 rollback: fe_suelta_deshacer no es la de la 288 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda288r$;
drop trigger if exists trg_fe_cruces_cierra_suelta on public.fe_cruces;
drop trigger if exists trg_fe_emisor_destino_cierra_suelta on public.fe_emisor_destino;
drop function if exists public._fe_aviso_suelta_cerrar_por_fuera();
drop function if exists public.fe_suelta_estado(uuid);
-- Cuerpo de la 274 tal cual (supabase/migrations/274_fe_aviso_sueltas.sql, sección 7)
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
revoke all on function public.fe_suelta_deshacer(uuid) from public, anon, authenticated;
grant execute on function public.fe_suelta_deshacer(uuid) to authenticated;
do $huella288r$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_suelta_deshacer(uuid)'::regprocedure) is distinct from 'f723245a95944ae193a474370ba31c5a' then
    raise exception '288 rollback: fe_suelta_deshacer no quedó como la de la 274';
  end if;
end
$huella288r$;
commit;
