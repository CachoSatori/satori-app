-- Vuelta atrás de la mig 229 (ítem 42: editar, fusionar con gancho I17, aceptar en lote con deshacer). Orden inverso.
-- Deja inv_producto_reasignar EXACTAMENTE como la deja la 228 (md5 35ffa74a…), inv_producto_activo como la 208 (md5
-- df6c9848…; Grok 350) y saca las funciones nuevas. NO borra las tablas
-- inv_lote ni inv_producto_edicion ni la columna inv_productos.inventariable: son decisiones de personas (SPEC-flujo-
-- compras-stock §3.3 regla 2). Sin las funciones nadie las escribe (no tienen grant de escritura); la 229 se puede volver
-- a aplicar (crea las tablas «si no existen»).
-- NO deshace los lotes aceptados ni las ediciones: las reglas de un lote son reglas comunes de la 208. Para devolver un lote,
-- ANTES de esto: inv_lote_deshacer(id, nota).
-- Acompaña un PR que saca supabase/migrations/229_inv_catalogo_editar_lote.sql de main (si no, Branching la reaplica); si la
-- 229 ya está en el ledger de prod, el .sql NO se borra (regla 10): se corrige con migración nueva.
begin;
do $rb229$
begin
  if to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is null then
    raise exception '229_rollback: la 229 no está en esta base: no hay nada que deshacer';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure)
     is distinct from '044c8d7b5a637b7e480a8d2cd7da5ca9' then
    raise exception '229_rollback: public.inv_producto_reasignar no es la de la 229 (md5 distinto: ¿la cambió otra migración?): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_producto_activo(uuid,boolean)'::regprocedure)
     is distinct from '03659179ee7e9bcf2ad1500cdd0a4975' then
    raise exception '229_rollback: public.inv_producto_activo no es la de la 229 (md5 distinto: ¿la cambió otra migración?): se para sin tocar nada';
  end if;
end
$rb229$;
drop function public.inv_lote_deshacer(uuid, text);
drop function public.inv_lote_aceptar(text, jsonb, uuid);
-- inv_producto_reasignar vuelve al cuerpo de la 228 (sin el gancho)
create or replace function public.inv_producto_reasignar(p_origen uuid, p_destino uuid, p_aplicar boolean, p_nota text,
                                                         p_confirmar_contenido boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  v_nota  text := nullif(btrim(coalesce(p_nota, '')), '');
  o       public.inv_productos%rowtype;
  d       public.inv_productos%rowtype;
  v_vie   uuid[];
  v_nue   uuid[] := '{}';
  v_llaves text[];
  v_k     text;
  v_loc   text;
  v_movs  jsonb;
  v_fotos int;
  v_ro    numeric;
  v_rd    numeric;
  v_lejos boolean;
  v_co    jsonb;
  v_cd    jsonb;
  v_cdis  boolean;
  v_conf  boolean := false;
  v_sync  jsonb;
  v_n     int;
  v_ac    int;
  v_id    uuid;
  rg      public.inv_linea_producto%rowtype;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Pasar un artículo a otro lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if p_aplicar is null then
    raise exception 'Falta decir si se aplica' using errcode = '22023';
  end if;
  if p_origen is null or p_destino is null or p_origen = p_destino then
    raise exception 'Elegí otro artículo como destino' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  if p_aplicar then
    -- 323 + 228 (224-2): el orden común de candados: llaves de las reglas (inv-regla:, como inv_linea_resolver) →
    -- inv-sync del local (como la 217 y el resolver por su trigger) → filas de los dos artículos (FOR UPDATE, por id)
    v_llaves := array(select distinct 'inv-regla:' || r.location_id || '|' || r.proveedor || '|' || r.llave
                        from public.inv_linea_producto r where r.vigente and r.producto_id = p_origen order by 1);
    foreach v_k in array v_llaves loop
      perform pg_advisory_xact_lock(hashtextextended(v_k, 208));
    end loop;
    select p.location_id into v_loc from public.inv_productos p where p.id = p_origen;
    if v_loc is not null then
      perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));
    end if;
    perform 1 from public.inv_productos p where p.id in (p_origen, p_destino) order by p.id for update;
  end if;
  select * into o from public.inv_productos p where p.id = p_origen;
  if not found then
    raise exception 'inv_producto_reasignar: no existe el artículo de origen' using errcode = '22023';
  end if;
  if p_aplicar and o.location_id is distinct from v_loc then
    raise exception 'El artículo «%» cambió mientras se pasaba: probá de nuevo', o.nombre using errcode = '40001';
  end if;
  select * into d from public.inv_productos p where p.id = p_destino;
  if not found then
    raise exception 'inv_producto_reasignar: no existe el artículo de destino' using errcode = '22023';
  end if;
  if not public._fe_puede_local(o.location_id) then
    raise exception 'Ese artículo no es de tu local' using errcode = '42501';
  end if;
  if o.location_id <> d.location_id then
    raise exception 'Los dos artículos tienen que ser del mismo local' using errcode = '22023';
  end if;
  if not d.activo then
    raise exception 'El artículo de destino está inactivo: activalo o elegí otro' using errcode = '22023';
  end if;
  if o.unidad <> d.unidad then
    raise exception 'Los dos artículos no tienen la misma unidad (% y %): pasá cada asociación con su factor desde «Cambiar»',
      o.unidad, d.unidad using errcode = '22023';
  end if;
  -- 322 (D-291-4): contenido de los dos (222). Distinto solo si los DOS lo tienen cargado.
  v_co := public._inv_reasignar_contenido(o);
  v_cd := public._inv_reasignar_contenido(d);
  v_cdis := v_co is not null and v_cd is not null
            and (o.unidad_base is distinct from d.unidad_base or o.contenido_base <> d.contenido_base);
  if exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_origen and r.vigente) then
    raise exception 'Este artículo ya se pasó a otro: deshacé eso primero' using errcode = '22023';
  end if;
  -- reglas vigentes, releídas (al aplicar, bajo candado)
  v_vie := array(select r.id from public.inv_linea_producto r where r.vigente and r.producto_id = p_origen order by r.id);
  -- 228 (224-1): inactivo y sin asociaciones: no hay nada que pasar (y pasarlo rompía el deshacer de un pase de la 217)
  if not o.activo and cardinality(v_vie) = 0 then
    raise exception '«%» ya está inactivo y no tiene asociaciones: no hay nada que pasar', o.nombre using errcode = '22023';
  end if;
  if p_aplicar and exists (select 1 from public.inv_linea_producto r
                            where r.id = any (v_vie)
                              and not ('inv-regla:' || r.location_id || '|' || r.proveedor || '|' || r.llave) = any (v_llaves)) then
    raise exception 'Las asociaciones de «%» cambiaron mientras se pasaba: probá de nuevo', o.nombre using errcode = '40001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'estado', m.estado, 'motivo_estado', m.motivo_estado,
                                               'estado_por', m.estado_por, 'estado_en', m.estado_en) order by m.id), '[]'::jsonb)
    into v_movs
    from public.inv_movimientos m
   where m.producto_id = p_origen and m.origen = 'fe' and m.regla_id = any (v_vie) and m.estado <> 'reemplazado';
  select count(*) into v_fotos from public.inv_movimientos m
   where m.producto_id = p_origen and m.origen = 'foto' and m.estado <> 'reemplazado';
  -- 324: la banda ×3 (la misma que la guarda de la 218) se calcula acá, también al aplicar (bajo candado)
  v_ro := public._inv_costo_referencia(p_origen, '{}'::jsonb);
  v_rd := public._inv_costo_referencia(p_destino, '{}'::jsonb);
  v_lejos := coalesce(v_ro > v_rd * 3 or v_ro * 3 < v_rd, false);
  if not p_aplicar then
    return jsonb_build_object('resultado', 'vista', 'reglas', cardinality(v_vie), 'movimientos', jsonb_array_length(v_movs),
                              'fotos_quedan', v_fotos, 'referencia_origen', v_ro, 'referencia_destino', v_rd,
                              'lejos_x3', v_lejos, 'contenido_origen', v_co, 'contenido_destino', v_cd,
                              'contenido_distinto', v_cdis);
  end if;
  if v_cdis then
    if p_confirmar_contenido is not true then
      raise exception 'Los dos artículos tienen distinto contenido (% % y % %): confirmá con una nota si de verdad es el mismo',
        o.contenido_base, o.unidad_base, d.contenido_base, d.unidad_base using errcode = '22023';
    end if;
    if v_nota is null or length(v_nota) < 3 then
      raise exception 'Escribí por qué se pasa aunque el contenido sea distinto (de 3 a 500 caracteres)' using errcode = '22023';
    end if;
    v_conf := true;
  end if;
  -- cada regla vigente del origen: queda reemplazada y nace la misma (proveedor, llave, factor) hacia el destino
  for rg in select * from public.inv_linea_producto r where r.id = any (v_vie) order by r.id loop
    update public.inv_linea_producto r set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
     where r.id = rg.id and r.vigente;
    get diagnostics v_n = row_count;
    if v_n <> 1 then
      raise exception 'Las asociaciones de «%» cambiaron mientras se pasaba: probá de nuevo', o.nombre using errcode = '40001';
    end if;
    insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                           producto_id, factor, creado_por, creado_rol)
    values (rg.location_id, rg.proveedor, rg.llave, rg.codigo_comercial, rg.cabys, rg.detalle_norm, rg.unidad,
            p_destino, rg.factor, v_uid, v_rol)
    returning id into v_id;
    v_nue := v_nue || v_id;
  end loop;
  update public.inv_productos p set activo = false, actualizado_en = now() where p.id = p_origen;
  v_sync := public.inv_compras_sincronizar(o.location_id);
  select count(*) filter (where m.estado <> 'reemplazado'), count(*) filter (where m.estado = 'a_confirmar')
    into v_n, v_ac
    from public.inv_movimientos m where m.regla_id = any (v_nue);
  insert into public.inv_producto_reasignacion (location_id, origen_id, destino_id, origen_activo_antes, reglas_viejas,
                                                reglas_nuevas, movimientos, resultado, nota, contenido_confirmado, por, rol)
  values (o.location_id, p_origen, p_destino, o.activo, v_vie, v_nue, v_movs,
          jsonb_build_object('movimientos', v_n, 'a_confirmar', v_ac, 'fotos_quedan', v_fotos,
                             'referencia_origen', v_ro, 'referencia_destino', v_rd, 'lejos_x3', v_lejos,
                             'contenido_origen', v_co, 'contenido_destino', v_cd, 'contenido_distinto', v_cdis),
          v_nota, v_conf, v_uid, v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'reasignado', 'id', v_id, 'reglas', cardinality(v_nue), 'movimientos', v_n,
                            'a_confirmar', v_ac, 'fotos_quedan', v_fotos, 'referencia_origen', v_ro,
                            'referencia_destino', v_rd, 'lejos_x3', v_lejos, 'contenido_origen', v_co,
                            'contenido_destino', v_cd, 'contenido_distinto', v_cdis, 'contenido_confirmado', v_conf,
                            'sincronizado', v_sync);
end;
$function$;
revoke all on function public.inv_producto_reasignar(uuid, uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.inv_producto_reasignar(uuid, uuid, boolean, text, boolean) to authenticated;
-- inv_producto_activo vuelve al cuerpo de la 208 (sin el freno del pase vigente, Grok 350)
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
  update public.inv_productos p set activo = p_activo, actualizado_en = now() where p.id = p_id;
  return jsonb_build_object('resultado', case when p_activo then 'activo' else 'inactivo' end);
end;
$function$;
revoke all on function public.inv_producto_activo(uuid, boolean) from public, anon, authenticated;
grant execute on function public.inv_producto_activo(uuid, boolean) to authenticated;
drop function public._inv_freno_baja_articulo(uuid);
drop function public.inv_producto_editar(uuid, text, text, text, boolean, text);
do $rb229fin$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure)
     is distinct from '35ffa74ae1e20e8d415d2586e39fe8c1' then
    raise exception '229_rollback: inv_producto_reasignar no quedó como la de la 228: no se tocó nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_producto_activo(uuid,boolean)'::regprocedure)
     is distinct from 'df6c9848adeda356ef9fc1fa5f13f2a2' then
    raise exception '229_rollback: inv_producto_activo no quedó como la de la 208: no se tocó nada';
  end if;
end
$rb229fin$;
commit;
