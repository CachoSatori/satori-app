-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 228 · Menores de la 224 (cola #51) · «Visto» acotado a ahora (Grok 325) · «Asociar igual»      ║
-- ║       verificado e idempotente (Grok 326)                                                       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-228).
-- Numeración: 225 (#457) y 226 (#459) están en PRs abiertos; la 227 la toma el ítem 42 en otro PR. Por eso 228.
--
-- Qué cambia (CREATE OR REPLACE de 5 funciones; ninguna tabla, ningún dato, ninguna firma ni grant):
--   1. inv_producto_reasignar (224) — menor 224-1: un artículo INACTIVO y SIN asociaciones vigentes ya no se «pasa» (22023,
--      también en la vista). Era el caso del pase de la 217: deja el artículo inactivo con sus reglas dadas de baja; pasarlo
--      a otro le cambiaba `actualizado_en`, y el deshacer de la 217 devolvía las reglas (vigentes) pero NO reactivaba el
--      artículo (mira ese `actualizado_en`): quedaba una regla vigente en un inactivo. Pasar un inactivo sin reglas no movía
--      nada (ni reglas ni compras): no se pierde ningún uso. Lo demás, igual (inactivo CON reglas sigue pasando: 224 caso 9c).
--   2. Orden de candados — menor 224-2: la 217 (pasar lo anterior y su deshacer) toma inv-sync y DESPUÉS escribe filas de
--      inv_productos; la 224 tomaba las filas (FOR UPDATE) y después inv-sync: podían trabarse (deadlock, 40P01). Sin tocar
--      la 217 ni el resolver (208), el orden común queda: candados de llave «inv-regla:» → «inv-sync:<local>» → filas de los
--      artículos. Cambian: inv_producto_reasignar y inv_producto_reasignacion_deshacer (inv-sync antes del FOR UPDATE) y el
--      trigger S4 `_inv_regla_a_activo` (toma inv-sync del local antes de su FOR SHARE, así el resolver, que entra por ese
--      trigger, sigue el mismo orden: inv-regla → inv-sync → fila del artículo; después su inv_compras_sincronizar vuelve a
--      pedir inv-sync, que ya tiene).
--      Límite que queda (PRE-EXISTENTE, 208 ↔ 217, no lo abre la 224): el resolver da de baja la regla vieja de su llave ANTES
--      de pedir inv-sync, y la 217 escribe esas filas de inv_linea_producto con inv-sync tomado. Cerrarlo exige tocar
--      inv_linea_resolver o la 217 (DECISIÓN DEL DUEÑO; Postgres lo corta con 40P01 y la persona reintenta: no deja nada a medias).
--   3. aviso_marcar_visto (220) — Grok 325: `p_hasta` se acota a now() (un «visto hasta» en el futuro escondía los cambios que
--      llegaran hasta esa hora). Si la fila ya tenía uno en el futuro, se baja a now() en el próximo «Visto». Nunca retrocede
--      por debajo de lo ya visto. p_hasta null → 22023 (la 220 lo rechazaba por el not null). Pasa a plpgsql (sigue INVOKER). La parte de «más de 50» está en el cliente (CambiosProveedoresInicio).
--   4. inv_asociar_igual_registrar (222) — Grok 326: (a) la línea tiene que estar ASOCIADA a ese artículo (regla vigente
--      local + emisor + llave → producto), si no 22023; (b) idempotente: la misma línea, el mismo artículo y el mismo aviso
--      devuelven `ya_estaba` con la fila de antes (candado por línea y artículo: dos toques a la vez dejan UNA fila).
-- Quién: igual que antes en las 5 (no cambia ningún permiso). Ninguna función escribe cash_movements. Sagrados intactos.
-- Guarda (R13): para sin tocar nada si el cuerpo vivo de cualquiera de las 5 no es el de su migración (md5 sin espacios: el
-- archivo de la 224 / 220 / 222 cargado en Postgres 16; la batería lo confirma en staging), si inv_linea_resolver no es la de
-- la 208 o las funciones de la 217 no son las de la 217 (el orden de candados se razonó sobre esos cuerpos), o si
-- inv_compras_sincronizar ya no toma «inv-sync:» (la 226, #459, la reemplaza: por eso acá no se mira su md5 sino su candado).
-- Vuelta atrás: scripts/sql/228_rollback.sql (los 5 cuerpos anteriores, tal cual). Pruebas: scripts/sql/228_pruebas.py.

-- ── 0. Guarda ────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda228$
declare
  v_esp jsonb := jsonb_build_object(
    'inv_producto_reasignar', 'c7451ededc10492a628842dc88c14f88',
    'inv_producto_reasignacion_deshacer', '704350930f07659e4e2f0c6377216b80',
    '_inv_regla_a_activo', '71339871e524bd312f127ffb5eedd6c3',
    'aviso_marcar_visto', '2fee47cecfe8665ce4dfa6a74f6a5e2b',
    'inv_asociar_igual_registrar', 'fad36d3278f9e816fa18f45d94521d05',
    'inv_linea_resolver', '1f4730478c63670d7fa1d198bd76d255',
    '_fe_emisor_gasto_pase_revertir', 'b3f32d964d69ba298226d2b2f461fc2e',
    'fe_emisor_gasto_pasar_anterior', '129a51df5fc3f93b799af51ef1384f69');
  v_k text;
  v_md5 text;
begin
  if to_regprocedure('public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)') is null
     or to_regprocedure('public.inv_producto_reasignacion_deshacer(uuid,text)') is null
     or to_regprocedure('public._inv_regla_a_activo()') is null
     or to_regprocedure('public.aviso_marcar_visto(text,timestamptz)') is null
     or to_regprocedure('public.inv_asociar_igual_registrar(text,uuid,text)') is null then
    raise exception '228: falta la 220, la 222 o la 224: se para sin tocar nada';
  end if;
  for v_k in select jsonb_object_keys(v_esp) loop
    select string_agg(md5(regexp_replace(p.prosrc, '\s', '', 'g')), ',') into v_md5
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = v_k;
    if v_md5 is distinct from v_esp ->> v_k then
      raise exception '228: public.% no es la versión esperada (md5 %; ¿la 228 ya corrió?): se para sin tocar nada', v_k, coalesce(v_md5, 'no existe');
    end if;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_compras_sincronizar'
         and position('hashtextextended(''inv-sync:''' in p.prosrc) > 0) <> 1 then
    raise exception '228: public.inv_compras_sincronizar ya no toma el candado inv-sync: (el orden de candados cambia): se para sin tocar nada';
  end if;
end
$guarda228$;

-- ── 1. Pasar un artículo a otro (224): frena inactivo sin reglas (224-1) · inv-sync antes de las filas (224-2) ─────────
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

-- ── 2. Deshacer (224): inv-sync antes de las filas de los artículos (224-2) ──────────────────────────────────────
create or replace function public.inv_producto_reasignacion_deshacer(p_id uuid, p_nota text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  g      public.inv_producto_reasignacion%rowtype;
  m      jsonb;
  v_n    int;
  v_nm   int := 0;
  v_fuera int;
  v_sync jsonb;
  v_k    text;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo deshace el dueño o el contador' using errcode = '42501';
  end if;
  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then
    raise exception 'Escribí por qué se deshace (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select * into g from public.inv_producto_reasignacion r where r.id = p_id;
  if not found then
    raise exception 'Ese cambio no existe' using errcode = '22023';
  end if;
  if not public._fe_puede_local(g.location_id) then
    raise exception 'Ese cambio no es de tu local' using errcode = '42501';
  end if;
  -- 323 + 228 (224-2): llaves de las reglas → inv-sync del local → filas de los artículos (el orden común)
  for v_k in select distinct 'inv-regla:' || r.location_id || '|' || r.proveedor || '|' || r.llave
               from public.inv_linea_producto r where r.id = any (g.reglas_viejas || g.reglas_nuevas) order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(v_k, 208));
  end loop;
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));
  perform 1 from public.inv_productos p where p.id in (g.origen_id, g.destino_id) order by p.id for update;
  select * into g from public.inv_producto_reasignacion r where r.id = p_id for update;
  if not g.vigente then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', p_id);
  end if;
  -- fail closed: si alguna regla nueva ya no está vigente (alguien la cambió después), no se toca nada
  select count(*) into v_n from public.inv_linea_producto r where r.id = any (g.reglas_nuevas) and r.vigente;
  if v_n <> cardinality(g.reglas_nuevas) then
    raise exception 'De las % asociaciones que se pasaron, % cambiaron después: deshacé primero ese cambio (o corregilas desde «Cambiar»)',
      cardinality(g.reglas_nuevas), cardinality(g.reglas_nuevas) - v_n using errcode = '22023';
  end if;
  -- 1. las reglas nuevas salen y sus compras dejan de contar
  update public.inv_linea_producto r set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
   where r.id = any (g.reglas_nuevas);
  update public.inv_movimientos x set estado = 'reemplazado', motivo_estado = 'reasignacion_deshecha', estado_por = v_uid, estado_en = now()
   where x.regla_id = any (g.reglas_nuevas) and x.estado <> 'reemplazado';
  get diagnostics v_fuera = row_count;
  -- 2. las reglas viejas vuelven (las mismas filas)
  update public.inv_linea_producto r set vigente = true, reemplazado_por = null, reemplazado_en = null
   where r.id = any (g.reglas_viejas) and not r.vigente;
  get diagnostics v_n = row_count;
  if v_n <> cardinality(g.reglas_viejas) then
    raise exception 'No se pudieron devolver las % asociaciones del artículo (volvieron %): no se tocó nada',
      cardinality(g.reglas_viejas), v_n using errcode = '22023';
  end if;
  -- 3. sus compras vuelven al estado que tenían (mismas filas; también lo confirmado a mano)
  for m in select * from jsonb_array_elements(g.movimientos) loop
    update public.inv_movimientos x
       set estado = m ->> 'estado', motivo_estado = m ->> 'motivo_estado',
           estado_por = (m ->> 'estado_por')::uuid, estado_en = (m ->> 'estado_en')::timestamptz
     where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado'
       and not exists (select 1 from public.inv_movimientos o where o.origen_linea = x.origen_linea and o.estado <> 'reemplazado');
    get diagnostics v_n = row_count;
    v_nm := v_nm + v_n;
  end loop;
  if v_nm <> jsonb_array_length(g.movimientos) then
    raise exception 'No se pudieron devolver las % compras del artículo (volvieron %): no se tocó nada',
      jsonb_array_length(g.movimientos), v_nm using errcode = '22023';
  end if;
  -- 4. el origen vuelve a como estaba (si sigue inactivo)
  update public.inv_productos p set activo = g.origen_activo_antes, actualizado_en = now()
   where p.id = g.origen_id and not p.activo and g.origen_activo_antes;
  -- 5. lo que llegó entre medio (facturas nuevas, notas) se acomoda con el mecanismo de siempre
  v_sync := public.inv_compras_sincronizar(g.location_id);
  update public.inv_producto_reasignacion r set vigente = false, deshecho_por = v_uid, deshecho_en = now(), nota_baja = v_nota
   where r.id = p_id;
  return jsonb_build_object('resultado', 'deshecho', 'id', p_id, 'reglas', cardinality(g.reglas_viejas), 'movimientos', v_nm,
                            'fuera', v_fuera, 'sincronizado', v_sync);
end;
$function$;

-- ── 3. Trigger S4 (224): inv-sync del local antes del FOR SHARE del artículo (224-2) ─────────────────────────────
create or replace function public._inv_regla_a_activo()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_activo boolean;
begin
  -- 228 (224-2): el orden común (inv-regla → inv-sync → fila del artículo). Quien inserta (resolver o reasignar) ya tiene
  -- su inv-regla; el inv_compras_sincronizar que viene después vuelve a pedir inv-sync, que ya tiene (mismo candado).
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || new.location_id, 208));
  -- FOR SHARE: si reasignar tiene la fila del artículo (FOR UPDATE), espera a que termine y lee cómo quedó
  select p.activo into v_activo from public.inv_productos p where p.id = new.producto_id for share;
  if v_activo is not true then
    raise exception 'Elegí un producto activo de este local' using errcode = '22023',
      detail = 'inv_linea_producto: una regla vigente no puede apuntar a un artículo inactivo (mig 224)';
  end if;
  return new;
end;
$function$;

-- ── 4. «Visto» de los avisos (220): p_hasta acotado a ahora (Grok 325) ─────────────────────────────────────────────
create or replace function public.aviso_marcar_visto(p_aviso text, p_hasta timestamptz)
returns timestamptz
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_hasta timestamptz;
begin
  -- sin instante no se marca nada (la 220 lo rechazaba por el not null; least(null, now()) marcaría todo hasta ahora)
  if p_hasta is null then
    raise exception 'aviso_marcar_visto: falta hasta cuándo se vio' using errcode = '22023';
  end if;
  insert into public.aviso_visto as v (usuario, aviso, visto_hasta)
  values (auth.uid(), p_aviso, least(p_hasta, now()))
  on conflict (usuario, aviso) do update
    set visto_hasta = greatest(least(v.visto_hasta, now()), excluded.visto_hasta),
        actualizado = now()
  returning v.visto_hasta into v_hasta;
  return v_hasta;
end;
$function$;
comment on function public.aviso_marcar_visto(text, timestamptz) is
  'Hallazgo 297: guarda el «visto hasta» del usuario para un aviso del Inicio; nunca retrocede y nunca pasa de now() (Grok 325, mig 228). INVOKER (RLS de aviso_visto). Mig 220.';

-- ── 5. «Asociar igual» (222): línea asociada a ese artículo e idempotente (Grok 326) ──────────────────────────────
create or replace function public.inv_asociar_igual_registrar(p_linea text, p_producto uuid, p_aviso text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol   text := public._fe_rol_compras();
  v_loc   text;
  v_m     text[] := regexp_match(coalesce(p_linea, ''), '^fe:([0-9A-Za-z]{50}):([1-9][0-9]{0,5})$');
  v_comp  uuid;
  v_prov  text;
  v_llave text;
  v_id    bigint;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';
  end if;
  if p_aviso is null or p_aviso not in ('otro_contenido', 'nombre', 'ambos') then
    raise exception 'inv_asociar_igual_registrar: aviso inválido' using errcode = '22023';
  end if;
  if v_m is null then
    raise exception 'inv_asociar_igual_registrar: la línea va como fe:<clave>:<n.º de línea>' using errcode = '22023';
  end if;
  select x.location_id into v_loc from public.inv_productos x where x.id = p_producto and x.activo;
  if v_loc is null then
    raise exception 'inv_asociar_igual_registrar: no existe ese artículo (o está inactivo)' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_loc) then
    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';
  end if;
  select c.id, c.emisor_cedula,
         public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
    into v_comp, v_prov, v_llave
    from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
   where c.clave = v_m[1] and l.numero_linea = v_m[2]::integer and c.location_id = v_loc;
  if v_comp is null then
    raise exception 'inv_asociar_igual_registrar: esa línea de factura no existe en este local' using errcode = '22023';
  end if;
  -- 326 (a): la línea tiene que estar asociada a ESE artículo (la regla vigente de su local, emisor y llave)
  if not exists (select 1 from public.inv_linea_producto r
                  where r.vigente and r.location_id = v_loc and r.proveedor = v_prov and r.llave = v_llave
                    and r.producto_id = p_producto) then
    raise exception 'inv_asociar_igual_registrar: esa línea no está asociada a ese artículo' using errcode = '22023';
  end if;
  -- 326 (b): idempotente. La misma línea, el mismo artículo y el mismo aviso quedan UNA vez (dos toques a la vez esperan)
  perform pg_advisory_xact_lock(hashtextextended('inv-asociar-igual:' || p_linea || '|' || p_producto, 228));
  select b.id into v_id from public.inv_producto_contenido_bitacora b
   where b.producto_id = p_producto and b.tipo = 'asociar_igual' and b.fe_linea = p_linea and b.aviso = p_aviso
   order by b.id limit 1;
  if v_id is not null then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_id);
  end if;
  insert into public.inv_producto_contenido_bitacora (tipo, producto_id, location_id, fe_linea, fe_comprobante_id, fe_numero_linea,
                                                      aviso, por, rol)
  values ('asociar_igual', p_producto, v_loc, p_linea, v_comp, v_m[2]::integer, p_aviso, auth.uid(), v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'registrado', 'id', v_id);
end;
$function$;
comment on function public.inv_asociar_igual_registrar(text, uuid, text) is
  'Mig 222 (D10) + 228 (Grok 326). «Asociar igual» pasado por alto un aviso: una fila asociar_igual en la bitácora de contenido, con la línea como fe:<clave>:<n.º>, SOLO si la línea está asociada a ese artículo; idempotente (misma línea, artículo y aviso → ya_estaba). No asocia ni toca inv_linea_resolver.';

-- ── 6. Verificación (si algo no quedó como se espera, aborta toda la migración) ─────────────────────────────────────
do $verif228$
begin
  if has_function_privilege('anon', 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.inv_producto_reasignacion_deshacer(uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.aviso_marcar_visto(text,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.inv_asociar_igual_registrar(text,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._inv_regla_a_activo()', 'EXECUTE') then
    raise exception '228: alguna función quedó ejecutable por quien no debe';
  end if;
  if not has_function_privilege('authenticated', 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.aviso_marcar_visto(text,timestamptz)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.inv_asociar_igual_registrar(text,uuid,text)', 'EXECUTE') then
    raise exception '228: authenticated perdió el permiso de alguna función';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.aviso_marcar_visto(text,timestamptz)'::regprocedure) then
    raise exception '228: aviso_marcar_visto tiene que seguir SECURITY INVOKER';
  end if;
end
$verif228$;
