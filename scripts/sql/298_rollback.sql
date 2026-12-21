-- 298 · Vuelta atrás del esquema de vínculos (Recetario PR 6).
-- Vuelve las tres funciones reemplazadas a su cuerpo anterior (el gancho de la 229 vacío, inv_producto_activo de la 229 e
-- inv_receta_lote_deshacer de la 292: copiados tal cual), saca las funciones nuevas y saca las tres tablas SOLO si están
-- vacías: si ya tienen vínculos o preguntas, se quedan (son decisiones de personas, regla de la 229) y se avisa; sin las
-- funciones nadie las escribe ni las lee. OJO: con las tablas puestas, la 298 NO se puede volver a aplicar (su guarda se para
-- en «lo de la 298 ya existe»): para volver a prenderla hace falta una migración nueva que recree solo las funciones. Los lotes de «venta» e «ingredientes» quedan en inv_receta_lotes (292) y ya no
-- se deshacen. Las fichas que crearon «se vende tal cual» o «pedir la ficha» quedan (son de la 246).
-- Con la 298 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10). En staging, la fila del ledger
-- se saca a mano y aparte (no acá: R14).
begin;
drop function if exists public.inv_recetas_salud(text, integer);
drop function if exists public.inv_vinculos(text);
drop function if exists public.inv_insumo_preguntas(text, text);
drop function if exists public.inv_insumo_pregunta_responder(text, text, uuid, uuid, uuid[], numeric, boolean, text);
drop function if exists public.inv_insumo_preguntas_jefe(text, text, uuid, text);
drop function if exists public._inv_productos_del_area(text, text);
drop function if exists public.inv_insumo_pregunta_anular(uuid);
drop function if exists public.inv_insumo_pregunta_crear(uuid, text, text, uuid, text, uuid);
drop function if exists public.inv_insumo_producto_lote(uuid, text, jsonb);
drop function if exists public.inv_receta_pos_lote(uuid, text, jsonb);
drop function if exists public._inv_conversion_avisos(text, text, numeric);
drop function if exists public._inv_receta_pos_vigente(text, text, date);
drop function if exists public._inv_insumo_vinculos(text, uuid, date);
drop function if exists public._inv_vinculo_factor(text, text, numeric, numeric, numeric, text, text, numeric);
drop function if exists public._inv_vinculo_cambio_medida(text, text, numeric, numeric, text, text, numeric);
drop function if exists public._inv_vinculo_candados(text, text[], uuid[]);
drop function if exists public._inv_vinculo_llave(text, text, text);
drop function if exists public._inv_insumo_desde(text, uuid, date);

-- el gancho de la 229, vacío otra vez (tal cual la 229)
create or replace function public._inv_freno_baja_articulo(p_producto uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $function$
  select null::text
$function$;
revoke all on function public._inv_freno_baja_articulo(uuid) from public, anon, authenticated;

-- inv_producto_activo de la 229 (tal cual)
create or replace function public.inv_producto_activo(p_id uuid, p_activo boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_loc text;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo owner, contador y el manager de ese local cambian el catálogo' using errcode = '42501';
  end if;
  select p.location_id into v_loc from public.inv_productos p where p.id = p_id;
  if v_loc is null then
    raise exception 'inv_producto_activo: no existe ese producto' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_loc) then
    raise exception 'Solo owner, contador y el manager de ese local cambian el catálogo' using errcode = '42501';
  end if;
  if p_activo is null then
    raise exception 'inv_producto_activo: falta activo' using errcode = '22023';
  end if;
  -- 229 (Grok 350): la fila primero (una fusión en curso la tiene FOR UPDATE: se espera y se ve su pase), después el pase
  perform 1 from public.inv_productos p where p.id = p_id for update;
  if p_activo and exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_id and r.vigente) then
    raise exception 'Este artículo se pasó a otro: para volver a usarlo, deshacé el pase («Pasado a otro artículo» → «Deshacer»)'
      using errcode = '22023';
  end if;
  update public.inv_productos p set activo = p_activo, actualizado_en = now() where p.id = p_id;
  return jsonb_build_object('resultado', case when p_activo then 'activo' else 'inactivo' end);
end;
$function$;

revoke all on function public.inv_producto_activo(uuid, boolean) from public, anon, authenticated;
grant execute on function public.inv_producto_activo(uuid, boolean) to authenticated;

-- inv_receta_lote_deshacer de la 292 (tal cual)
create or replace function public.inv_receta_lote_deshacer(p_lote uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_rol text := coalesce(public._recetario_rol(), ''); l public.inv_receta_lotes; f jsonb;
  v_ver public.inv_receta_versiones; v_ok int := 0; v_despues int := 0; v_res jsonb; v_r public.inv_receta_retiros;
begin
  -- primero quién es (rol de gerencia y cuenta activa), antes de mirar el lote: sin eso, 42501 (no «no existe»)
  if v_uid is null or v_rol not in ('owner', 'contador', 'manager')
     or not exists (select 1 from public.profiles pf where pf.id = v_uid and pf.is_active) then
    raise exception 'Deshace quien hizo el lote, el dueño o el contador' using errcode = '42501';
  end if;
  select * into l from public.inv_receta_lotes where id = p_lote for update;
  if not found then raise exception 'No existe ese lote' using errcode = '22023'; end if;
  -- el autor (si sigue en gerencia y activo) o owner/contador; siempre de ese local
  if not (l.location_id = any (public._recetario_mis_locales()) and (l.hecho_por = v_uid or v_rol in ('owner', 'contador'))) then
    raise exception 'Deshace quien hizo el lote, el dueño o el contador' using errcode = '42501';
  end if;
  if l.deshecho_en is not null then
    return coalesce(l.deshacer_resultado, '{}'::jsonb) || jsonb_build_object('ya_deshecho', true);
  end if;
  if l.tipo <> 'publicar' then raise exception 'este tipo de lote todavía no se deshace acá' using errcode = '22023'; end if;
  if l.hecho_en < now() - interval '30 days' then raise exception 'pasaron más de 30 días: ya no se deshace' using errcode = '22023'; end if;

  for f in select value from jsonb_array_elements(l.filas) with ordinality e(value, n) order by n desc loop
    continue when f->>'resultado' not in ('publicada', 'sin_cambios');
    select * into v_ver from public.inv_receta_versiones where id = (f->>'version')::uuid;
    if not exists (select 1 from public.inv_receta_propuestas pp where pp.id = (f->>'propuesta')::uuid and pp.estado = 'publicada' and pp.lote_id = p_lote)
       or exists (select 1 from public.inv_receta_versiones w where w.receta_id = v_ver.receta_id and w.location_id is not distinct from v_ver.location_id
                    and w.estado = 'publicada' and w.numero > v_ver.numero)
       or (f->>'resultado' = 'publicada' and exists (select 1 from public.inv_receta_retiros t where t.version_id = v_ver.id and t.anulado_en is null))
       or (f->>'retiro_creado' is not null and exists (select 1 from public.inv_receta_retiros t where t.id = (f->>'retiro_creado')::uuid and t.anulado_en is not null)) then
      v_despues := v_despues + 1; continue;
    end if;
    if f->>'resultado' = 'publicada' then
      insert into public.inv_receta_retiros (version_id, motivo, lote_id, hecho_por) values (v_ver.id, 'deshacer', p_lote, v_uid);
    elsif f->>'retiro_anulado' is not null then
      select * into v_r from public.inv_receta_retiros where id = (f->>'retiro_anulado')::uuid;
      if not exists (select 1 from public.inv_receta_retiros t where t.version_id = v_ver.id and t.anulado_en is null) then
        insert into public.inv_receta_retiros (version_id, motivo, corregida_por, lote_id, hecho_por)
        values (v_r.version_id, v_r.motivo, v_r.corregida_por, p_lote, v_uid);
      end if;
    end if;
    if f->>'retiro_creado' is not null then
      update public.inv_receta_retiros set anulado_por = v_uid, anulado_en = now() where id = (f->>'retiro_creado')::uuid and anulado_en is null;
    end if;
    update public.inv_receta_propuestas set estado = 'enviada', version_publicada = null, lote_id = null, resuelto_por = null,
           resuelto_en = null, actualizado_en = now()
     where id = (f->>'propuesta')::uuid;
    v_ok := v_ok + 1;
  end loop;
  v_res := jsonb_build_object('lote', p_lote, 'deshechos', v_ok, 'cambiados_despues', v_despues, 'ya_deshecho', false);
  update public.inv_receta_lotes set deshecho_por = v_uid, deshecho_en = now(), deshacer_resultado = v_res where id = p_lote;
  return v_res;
end $$;

revoke all on function public.inv_receta_lote_deshacer(uuid) from public, anon;
grant execute on function public.inv_receta_lote_deshacer(uuid) to authenticated, service_role;
drop function if exists public._inv_vinculos_lote_deshacer(uuid, uuid);
drop function if exists public._inv_vinculos_rol(text);

do $vuelta298$
begin
  if not exists (select 1 from public.inv_receta_pos) and not exists (select 1 from public.inv_insumo_producto)
     and not exists (select 1 from public.inv_insumo_preguntas) then
    drop table public.inv_insumo_producto;
    drop table public.inv_receta_pos;
    drop table public.inv_insumo_preguntas;
    drop function if exists public._inv_vinculo_candado();
    drop function if exists public._inv_vinculo_local();
    drop function if exists public._inv_pregunta_candado();
  else
    raise notice '298 vuelta atrás: las tablas de vínculos y preguntas tienen datos de personas: se quedan (sin funciones que las usen)';
  end if;
end $vuelta298$;
commit;
