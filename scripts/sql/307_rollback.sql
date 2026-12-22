-- 307 · Vuelta atrás: saca el cierre del jefe y devuelve «Pedir reconteo» de la 296 (sin el contador). Lo que un cierre ya hizo
-- valer SIGUE valiendo (es un conteo aprobado como cualquiera; lo que falte lo aprueba gerencia como antes) y los productos que
-- salieron de un lugar quedan afuera. Si hubo cierres, la tabla y la columna cierre_id se quedan, sin acceso, como rastro.
-- Con la 307 en el ledger de prod va como migración nueva (regla 10). La Edge conteo-cierre-email se saca en ese mismo PR.
begin;
do $guarda307r$
begin
  if (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = to_regprocedure('public.inv_conteo_pedir_reconteo(uuid,text)'))
     is distinct from 'cc738c5c068f42df2f8b63af63895fb1' then
    raise exception '307 rollback: inv_conteo_pedir_reconteo no es la de la 307: se para sin tocar nada';
  end if;
end $guarda307r$;

drop trigger inv_conteo_envios_cierre on public.inv_conteo_envios;
drop function public._inv_cierre_envio_nuevo(), public.inv_aparato_cierre_ver(text, text, date),
  public.inv_aparato_cierre_cerrar(text, text, uuid, uuid, text, boolean, jsonb, date), public.inv_conteo_cierre_estado(text, text, date),
  public.inv_conteo_cierre_reabrir(uuid, text), public.inv_conteo_cierres_pendientes(), public.inv_cierre_correo_permiso(uuid, text),
  public.inv_cierre_correo_tomar(uuid, boolean), public.inv_cierre_correo_resultado(uuid, integer, boolean, text, boolean);

create or replace function public.inv_conteo_pedir_reconteo(p_envio uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'pide reconteo el owner o el manager del local' using errcode = '42501';
  end if;
  if e.origen <> 'app' or e.tipo = 'prueba' then
    raise exception 'ese conteo no se recuenta (es de la planilla o de prueba)' using errcode = 'P0001';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se pide reconteo del último' using errcode = 'P0001'; end if;
  if public._inv_hoy_cr() > e.fecha_conteo + 1 then
    raise exception 'la fecha de conteo % ya cerró: el reconteo no podría entrar', e.fecha_conteo using errcode = 'P0001';
  end if;
  if length(v_motivo) < 3 or length(v_motivo) > 200 then
    raise exception 'escribí el motivo del reconteo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  if e.reconteo_en is not null then    -- repetido: queda el primero
    return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', true, 'motivo', e.reconteo_motivo,
                              'aprobado', e.aprobado_en is not null);
  end if;
  update public.inv_conteo_envios set reconteo_motivo = v_motivo, reconteo_por = auth.uid(), reconteo_en = now()
   where id = p_envio;
  return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', false, 'motivo', v_motivo, 'aprobado', e.aprobado_en is not null);
end $$;

drop function public._inv_cierre_json(public.inv_conteo_cierres), public._inv_cierre_jefes(text, text), public._inv_cierre_aparato(text, text),
  public._inv_cierre_resumen(text, text, date), public._inv_cierre_vencido(date, timestamptz), public._inv_cierre_abierto(text, text, date),
  public._inv_cierre_ultimo(text, text, date), public._inv_cierre_contable(date), public._inv_cierre_fechas(text, text);
alter table public.inv_conteo_areas drop column cierre_desde;
do $rastro307$
begin
  if not exists (select 1 from public.inv_conteo_cierres) then
    alter table public.inv_conteo_envios drop column cierre_id;
    drop table public.inv_conteo_cierres;
  end if;
end $rastro307$;
commit;
