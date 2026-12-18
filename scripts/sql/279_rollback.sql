-- 279 · Vuelta atrás del link de inscripción de empleados por negocio y el contacto del negocio.
-- Saca las 13 funciones nuevas y devuelve club_cumple_lista y club_cumple_marcar EXACTAS de la 173 (guarda: las vivas
-- tienen que ser las de la 279). Los referentes creados desde la app (origen 'app') se quedan: son fichas normales.
-- Las tablas club_negocios_contacto y club_negocio_link_intentos se borran solo si están vacías; con datos se conservan (sin
-- funciones que la lean o escriban: nadie llega a ella) y se corrige con una migración nueva.
-- El check de club_miembros.origen vuelve al de la 150 (app | migracion) SOLO si no hay miembros con origen
-- 'link_negocio'; si los hay, se para sin tocar nada: son referentes reales (activos, con saldo posible) y no se borran.
-- Con la 279 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10); este archivo no toca el ledger.
-- En STAGING, después de correrlo, la fila del ledger se saca a mano (solo staging):
--   delete from supabase_migrations.schema_migrations where version = '279';
begin;
do $guarda279r$
begin
  if exists (select 1 from public.club_miembros where origen = 'link_negocio') then
    raise exception '279 rollback: hay miembros inscriptos por el link de un negocio: se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.club_cumple_lista(text,date)'::regprocedure)
       is distinct from '6c320b9ffecfc2087c9f5d10f4b364b4'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.club_cumple_marcar(uuid,text,date)'::regprocedure)
       is distinct from '1c7e98b651105c06e177112981622bc7' then
    raise exception '279 rollback: club_cumple_lista o club_cumple_marcar no son los de la 279 (md5): se para sin tocar nada';
  end if;
end
$guarda279r$;
drop function if exists public.club_ranking_negocios(date, text);
drop function if exists public.club_negocio_link(uuid, boolean);
drop function if exists public.club_negocio_contacto_guardar(uuid, text, text);
drop function if exists public.club_negocio_ficha(uuid);
drop function if exists public.club_referente_autoalta_negocio(text, jsonb);
drop function if exists public.club_negocio_inscripcion_ver(text);
drop function if exists public.club_referente_alta(jsonb, uuid, text);
drop function if exists public._club_referente_crear(text, uuid, jsonb, text, text);
drop function if exists public._club_referente_validar(jsonb, boolean);
drop function if exists public.club_negocio_reasignacion_deshacer(bigint);
drop function if exists public._club_nombres_coinciden(text, text);
drop function if exists public._club_nombre_palabras(text);
drop function if exists public._club_negocio_gerencia(uuid);
do $tabla279r$
begin
  if not exists (select 1 from public.club_negocios_contacto) then
    drop table public.club_negocios_contacto;
  end if;
  -- el historial de reasignaciones se conserva si tiene filas (los referentes reasignados se quedan donde están)
  if to_regclass('public.club_negocio_link_intentos') is not null then
    if not exists (select 1 from public.club_negocio_link_intentos) then
      drop table public.club_negocio_link_intentos;
    end if;
  end if;
end
$tabla279r$;
alter table public.club_miembros drop constraint club_miembros_origen_check;
alter table public.club_miembros add constraint club_miembros_origen_check
  check (origen = any (array['app'::text, 'migracion'::text]));
-- cumpleaños: los cuerpos de la 173, tal cual
create or replace function public.club_cumple_lista(p_location text, p_hoy date)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  with cfg as (select * from public.club_cumple_cfg(p_location)),
  s as (
    select m.id, m.nombre, f.cumple, (f.cumple - p_hoy) as faltan, c.telefono is not null as con_whatsapp
      from public.club_miembros m
      join public.club_miembro_roles r on r.miembro_id = m.id and r.rol = 'socio' and r.estado = 'activo'
      join public.club_miembros_contacto c on c.miembro_id = m.id and c.cumple_dia is not null and c.cumple_permiso_en is not null
      cross join cfg
      cross join lateral (select public.club_cumple_proximo(c.cumple_dia, c.cumple_mes, p_hoy) as cumple) f
     where m.location_id = p_location and m.estado = 'activo' and cfg.activo
       and f.cumple <= p_hoy + cfg.dias_antes
       and not exists (select 1 from public.club_cumple_envios e
                        where e.miembro_id = m.id and e.anio = extract(year from f.cumple)::int))
  select public.club_cumple_cfg_json(public.club_cumple_cfg(p_location)) || jsonb_build_object(
           'hoy', p_hoy,
           'socios', coalesce((select jsonb_agg(jsonb_build_object('miembro_id', s.id, 'nombre', s.nombre, 'faltan', s.faltan,
                                                                  'con_whatsapp', s.con_whatsapp)
                                                order by s.faltan, s.nombre) from s), '[]'::jsonb))
$$;
revoke all on function public.club_cumple_lista(text, date) from public, anon, authenticated;
create or replace function public.club_cumple_marcar(p_miembro uuid, p_location text, p_hoy date)
returns jsonb
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  v_cfg public.club_cumple_config%rowtype := public.club_cumple_cfg(p_location);
  v_m   public.club_miembros%rowtype;
  v_c   public.club_miembros_contacto%rowtype;
  v_f   date;
begin
  if not v_cfg.activo then
    raise exception 'El beneficio de cumpleaños está apagado en este local (Club → Promociones)' using errcode = 'P0001';
  end if;
  select * into v_m from public.club_miembros m where m.id = p_miembro and m.location_id = p_location and m.estado = 'activo' for update;
  select * into v_c from public.club_miembros_contacto c where c.miembro_id = p_miembro;
  if v_m.id is null or v_c.cumple_dia is null or v_c.cumple_permiso_en is null
     or not exists (select 1 from public.club_miembro_roles r where r.miembro_id = p_miembro and r.rol = 'socio' and r.estado = 'activo') then
    raise exception 'Ese socio ya no está en la lista: recargá el Inicio' using errcode = 'P0001';
  end if;
  if v_c.telefono is null then
    raise exception 'Ese socio no tiene WhatsApp cargado' using errcode = 'P0001';
  end if;
  v_f := public.club_cumple_proximo(v_c.cumple_dia, v_c.cumple_mes, p_hoy);
  if v_f > p_hoy + v_cfg.dias_antes then
    raise exception 'Ese socio ya no está en la lista: recargá el Inicio' using errcode = 'P0001';
  end if;
  insert into public.club_cumple_envios (miembro_id, anio, location_id, enviado_por)
  values (p_miembro, extract(year from v_f)::int, p_location, auth.uid())
  on conflict (miembro_id, anio) do nothing;
  if not found then
    raise exception 'Ya se le mandó el saludo de cumpleaños de este año' using errcode = 'P0001';
  end if;
  perform public.club_auditar('cumple_enviar', 'club_cumple_envios', p_miembro, null,
                              jsonb_build_object('anio', extract(year from v_f)::int, 'local', p_location));
  return public.club_cumple_cfg_json(v_cfg) || jsonb_build_object(
    'nombre', v_m.nombre, 'whatsapp', v_c.telefono, 'cumple', v_f,
    'desde', v_f - v_cfg.dias_antes, 'hasta', v_f + v_cfg.dias_despues);
end;
$$;
revoke all on function public.club_cumple_marcar(uuid, text, date) from public, anon, authenticated;
commit;
