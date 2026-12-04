-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 224 · Desactivar un artículo y pasar sus asociaciones a otro (hallazgo 291)            ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Problema (hallazgo 291; dependencia de la pieza 4 de SPEC-contenido-por-unidad, «Completar contenido»): el catálogo
-- tiene artículos duplicados o mal creados (p. ej. dos artículos para el mismo producto, uno con el código del proveedor
-- en el nombre). Hoy solo hay `inv_producto_activo` (208): desactivar deja sus reglas vigentes apuntando a un artículo
-- inactivo, y `inv_compras_sincronizar` sigue sumando sus compras ahí. Pasar las reglas una por una («Cambiar», 208)
-- funciona pero es una a la vez, sin bitácora del conjunto ni vuelta atrás. Sin eso, la lista de la pieza 4 no llega a 0.
--
-- Qué agrega:
--   · inv_producto_reasignacion: bitácora (solo inserta; lo único que cambia después es «deshecha», una vez).
--   · inv_producto_reasignar(origen, destino, aplicar, nota): con aplicar = false SOLO dice qué pasaría (reglas,
--     compras, fotos que quedan, referencias de costo de los dos y si se alejan más de 3 veces). Con aplicar = true, en
--     una transacción: cada regla VIGENTE del origen queda «reemplazada» (como en inv_linea_resolver) y nace una copia
--     igual (mismo proveedor, llave y factor) que apunta al destino; el origen pasa a inactivo (no se borra); se corre
--     inv_compras_sincronizar del local (el mecanismo de siempre: las compras de FE del origen quedan «reemplazado ·
--     regla_nueva» y nacen las del destino; NINGUNA fila de inv_movimientos se edita fuera de su estado ni se borra).
--   · inv_producto_reasignacion_deshacer(id, nota): vuelta EXACTA. Las reglas nuevas quedan reemplazadas, sus compras
--     «reemplazado · reasignacion_deshecha»; las reglas viejas vuelven (las MISMAS filas, como el pase de la 217) y sus
--     compras vuelven al estado que tenían (mismas filas, mismo estado, motivo, quién y cuándo: también lo confirmado a
--     mano). El origen vuelve a como estaba. Si alguna regla nueva cambió después, se para sin tocar nada (fail closed).
-- Quién: owner y contador (D-291-1: cambia el costo de referencia del destino; el costo a mano ya es solo de ellos, 208).
-- Mismo local y misma unidad (D-291-2: el factor de la regla se copia tal cual; con otra unidad sería otro factor).
-- No toca: inv_linea_resolver, inv_compras_sincronizar, la guarda ×3, inv_producto_activo, inv_foto_lineas ni las compras
-- de foto (quedan en el origen; prod 3-dic: 0), fe_*, Caja, P&L, Edge, sagrados. No cambia ninguna función existente.
-- Guarda (R13): si falta la 208/217/218, si el cuerpo vivo de inv_compras_sincronizar no es el de la 218 (md5 sin
-- espacios, leído en PROD en solo lectura el 3-dic, ledger 221: 529f1a30…) o si algo de la 224 ya existe, se para.
-- Vuelta atrás: scripts/sql/224_rollback.sql. Pruebas: scripts/sql/224_pruebas.py (batería, mutaciones y P2).

-- ── 0. Guarda ────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda224$
begin
  if to_regprocedure('public.inv_compras_sincronizar(text)') is null or to_regprocedure('public._inv_costo_referencia(uuid,jsonb)') is null
     or to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null
     or to_regclass('public.inv_linea_producto') is null or to_regclass('public.fe_emisor_gasto_pase') is null then
    raise exception '224: falta la 208/217/218 (inv_compras_sincronizar / _inv_costo_referencia / fe_emisor_gasto_pase): se para sin tocar nada';
  end if;
  if to_regclass('public.inv_producto_reasignacion') is not null
     or to_regprocedure('public.inv_producto_reasignar(uuid,uuid,boolean,text)') is not null
     or to_regprocedure('public.inv_producto_reasignacion_deshacer(uuid,text)') is not null then
    raise exception '224: algo de la 224 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_compras_sincronizar') is distinct from '529f1a3083fe8b1e85f24e8eb576bb4b' then
    raise exception '224: public.inv_compras_sincronizar no es la de la 218 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda224$;

-- ── 1. Bitácora ──────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_producto_reasignacion (
  id                  uuid        primary key default gen_random_uuid(),
  location_id         text        not null references public.locations (id),
  origen_id           uuid        not null references public.inv_productos (id),
  destino_id          uuid        not null references public.inv_productos (id),
  origen_activo_antes boolean     not null,
  reglas_viejas       uuid[]      not null,
  reglas_nuevas       uuid[]      not null,
  -- compras de FE del origen que contaban (o esperaban confirmación) antes: { id, estado, motivo_estado, estado_por, estado_en }
  movimientos         jsonb       not null default '[]'::jsonb check (jsonb_typeof(movimientos) = 'array'),
  resultado           jsonb       not null default '{}'::jsonb,
  nota                text        check (nota is null or length(nota) <= 500),
  por                 uuid        not null,
  rol                 text        not null,
  en                  timestamptz not null default now(),
  vigente             boolean     not null default true,
  deshecho_por        uuid,
  deshecho_en         timestamptz,
  nota_baja           text        check (nota_baja is null or length(nota_baja) <= 500),
  constraint inv_producto_reasignacion_distintos_chk check (origen_id <> destino_id),
  constraint inv_producto_reasignacion_reglas_chk check (cardinality(reglas_viejas) = cardinality(reglas_nuevas)),
  constraint inv_producto_reasignacion_deshecho_chk check (vigente = (deshecho_en is null) and vigente = (deshecho_por is null))
);
-- un artículo se pasa a otro una vez a la vez (para volver a pasarlo, se deshace lo anterior)
create unique index inv_producto_reasignacion_origen_uq on public.inv_producto_reasignacion (origen_id) where vigente;
create index inv_producto_reasignacion_destino_idx on public.inv_producto_reasignacion (destino_id);
create index inv_producto_reasignacion_local_idx on public.inv_producto_reasignacion (location_id, en desc);
comment on table public.inv_producto_reasignacion is
  'Mig 224 (hallazgo 291). Bitácora de «desactivar y pasar a otro artículo»: qué reglas se pasaron (viejas → nuevas, en el mismo orden), cómo estaban las compras del origen y quién lo hizo. Solo inserta; lo único que cambia después es «deshecha» (una vez). La escriben SOLO inv_producto_reasignar e inv_producto_reasignacion_deshacer.';

create function public._inv_producto_reasignacion_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'inv_producto_reasignacion: la bitácora no se borra' using errcode = '42501';
  end if;
  if not (old.vigente and not new.vigente)
     or (to_jsonb(new) - array['vigente', 'deshecho_por', 'deshecho_en', 'nota_baja'])
        is distinct from (to_jsonb(old) - array['vigente', 'deshecho_por', 'deshecho_en', 'nota_baja']) then
    raise exception 'inv_producto_reasignacion: solo se marca deshecha, una vez' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function public._inv_producto_reasignacion_inmutable() from public, anon, authenticated;
create trigger trg_inv_producto_reasignacion_inmutable before update or delete on public.inv_producto_reasignacion
  for each row execute function public._inv_producto_reasignacion_inmutable();
create trigger trg_inv_producto_reasignacion_sin_truncate before truncate on public.inv_producto_reasignacion
  for each statement execute function public._inv_producto_reasignacion_inmutable();

alter table public.inv_producto_reasignacion enable row level security;
create policy inv_producto_reasignacion_leer on public.inv_producto_reasignacion
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
revoke all on table public.inv_producto_reasignacion from public, anon, authenticated;
grant select on table public.inv_producto_reasignacion to authenticated;

-- ── 2. Pasar un artículo a otro ────────────────────────────────────────────────────────────────────────────
-- → vista: { resultado: 'vista', reglas, movimientos, fotos_quedan, referencia_origen, referencia_destino, lejos_x3 }
-- → aplicado: { resultado: 'reasignado', id, reglas, movimientos, a_confirmar, fotos_quedan, sincronizado }
create function public.inv_producto_reasignar(p_origen uuid, p_destino uuid, p_aplicar boolean, p_nota text)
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
  v_movs  jsonb;
  v_fotos int;
  v_ro    numeric;
  v_rd    numeric;
  v_sync  jsonb;
  v_n     int;
  v_conf  int;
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
  select * into o from public.inv_productos p where p.id = p_origen;
  if not found then
    raise exception 'inv_producto_reasignar: no existe el artículo de origen' using errcode = '22023';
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
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || o.location_id, 208));
  if exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = p_origen and r.vigente) then
    raise exception 'Este artículo ya se pasó a otro: deshacé eso primero' using errcode = '22023';
  end if;
  v_vie := array(select r.id from public.inv_linea_producto r where r.vigente and r.producto_id = p_origen order by r.id);
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'estado', m.estado, 'motivo_estado', m.motivo_estado,
                                               'estado_por', m.estado_por, 'estado_en', m.estado_en) order by m.id), '[]'::jsonb)
    into v_movs
    from public.inv_movimientos m
   where m.producto_id = p_origen and m.origen = 'fe' and m.regla_id = any (v_vie) and m.estado <> 'reemplazado';
  select count(*) into v_fotos from public.inv_movimientos m
   where m.producto_id = p_origen and m.origen = 'foto' and m.estado <> 'reemplazado';
  v_ro := public._inv_costo_referencia(p_origen, '{}'::jsonb);
  v_rd := public._inv_costo_referencia(p_destino, '{}'::jsonb);
  if not p_aplicar then
    return jsonb_build_object('resultado', 'vista', 'reglas', cardinality(v_vie), 'movimientos', jsonb_array_length(v_movs),
                              'fotos_quedan', v_fotos, 'referencia_origen', v_ro, 'referencia_destino', v_rd,
                              'lejos_x3', coalesce(v_ro > v_rd * 3 or v_ro * 3 < v_rd, false));
  end if;
  -- cada regla vigente del origen: queda reemplazada y nace la misma (proveedor, llave, factor) hacia el destino
  for rg in select * from public.inv_linea_producto r where r.id = any (v_vie) order by r.id loop
    update public.inv_linea_producto r set vigente = false, reemplazado_por = v_uid, reemplazado_en = now() where r.id = rg.id;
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
    into v_n, v_conf
    from public.inv_movimientos m where m.regla_id = any (v_nue);
  insert into public.inv_producto_reasignacion (location_id, origen_id, destino_id, origen_activo_antes, reglas_viejas,
                                                reglas_nuevas, movimientos, resultado, nota, por, rol)
  values (o.location_id, p_origen, p_destino, o.activo, v_vie, v_nue, v_movs,
          jsonb_build_object('movimientos', v_n, 'a_confirmar', v_conf, 'fotos_quedan', v_fotos), v_nota, v_uid, v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'reasignado', 'id', v_id, 'reglas', cardinality(v_nue), 'movimientos', v_n,
                            'a_confirmar', v_conf, 'fotos_quedan', v_fotos, 'sincronizado', v_sync);
end;
$function$;
revoke all on function public.inv_producto_reasignar(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.inv_producto_reasignar(uuid, uuid, boolean, text) to authenticated;

-- ── 3. Deshacer, exacto ─────────────────────────────────────────────────────────────────────────────────────
create function public.inv_producto_reasignacion_deshacer(p_id uuid, p_nota text)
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
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));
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
revoke all on function public.inv_producto_reasignacion_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.inv_producto_reasignacion_deshacer(uuid, text) to authenticated;
