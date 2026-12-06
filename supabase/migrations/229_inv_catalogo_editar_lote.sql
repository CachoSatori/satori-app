-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 229 · Catálogo: editar, fusionar (gancho I17) y aceptar en lote con deshacer (ítem 42) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Ítem 42 (B1 de G-019; P0 punto 7 «edición del catálogo»; SPEC-flujo-compras-stock §2.7 I14/I17, §3.3, §4.1). Tres cosas:
--
-- (a) EDITAR un artículo: inv_producto_editar(id, nombre, area, categoria, inventariable, nota). Owner y contador
--     (D6-bis: el manager solo completa vacíos; acá no hay vacíos: nombre, área y categoría siempre están, y cambiarlos
--     cambia lo que ven todos). null = no cambia. Bitácora inv_producto_edicion (solo inserta: antes y después de lo que
--     cambió, nota, quién, rol). NO cambia la unidad (el factor de cada regla depende de ella) ni la cuenta del P&L
--     (fe_gastos_por_cuenta lee la cuenta del artículo en vivo: cambiarla reclasifica meses pasados → DECISIÓN DEL DUEÑO).
--     Columna nueva inv_productos.inventariable (default true = como hoy; nadie la lee todavía: la usa el conteo, PR 14).
-- (b) FUSIONAR dos duplicados = inv_producto_reasignar (224), el MISMO punto: no hay otra función. Se le cuelga el gancho
--     de I17 (§2.7: «no fusionar/desactivar un artículo con conteos o salidas vivas»): _inv_freno_baja_articulo(id)
--     devuelve el motivo del freno o null. HOY devuelve siempre null (no hay conteos ni salidas: PR 14 y 18); el PR 18 lo
--     reemplaza con guarda md5. inv_producto_reasignar se reemplaza (guarda md5 del cuerpo que deja la 228) con el MISMO cuerpo y tres
--     agregados: llama al gancho, la vista devuelve «freno» y aplicar frena (22023) si hay motivo. Con el gancho en null
--     el comportamiento es idéntico (contrato de igualdad: las baterías de la 224 y de la 228 corren igual con la 229 encima).
-- (c) ACEPTAR EN LOTE las sugerencias de «Por factura» en UNA transacción, con UN «Deshacer»:
--     · inv_lote_aceptar(local, items, op): por cada línea hace lo mismo que inv_linea_resolver (mismas validaciones, mismo
--       candado inv-regla:<local>|<proveedor>|<llave>, la regla vigente anterior queda reemplazada en cualquiera de las dos
--       tablas, nace la nueva) o crea el artículo nuevo con inv_producto_crear (la MISMA función); sincroniza UNA vez al
--       final (inv_compras_sincronizar, el mecanismo de siempre). Si una línea falla, no queda nada (antes: en fila, lo
--       anterior quedaba). «op» (uuid del cliente) hace que reintentar sin señal no duplique: la segunda vez dice
--       «ya_estaba». Guarda en inv_lote qué regla había antes de cada línea y cómo estaban sus compras.
--     · inv_lote_deshacer(id, nota): por cada línea, si la regla del lote SIGUE vigente: sale (sus compras quedan
--       «reemplazado · lote_deshecho»), vuelve la anterior (la MISMA fila) y sus compras vuelven al estado que tenían
--       (mismas filas, estado, motivo, quién y cuándo). Si la regla del lote se cambió después (alguien usó «Cambiar»),
--       esa línea NO se toca: el deshacer no pisa lo hecho después y lo dice. Si la anterior apuntaba a un artículo que
--       hoy está inactivo, tampoco (I14: ninguna regla vigente a un inactivo). Los artículos que creó el lote vuelven a
--       inactivo si nada vigente apunta a ellos (no se borran: el ledger los referencia). Si después se vuelve a aceptar
--       con el mismo nombre, unidad, área, categoría y cuenta, inv_lote_aceptar reactiva ese artículo en vez de chocar,
--       SOLO si la última baja fue ese deshacer y no está pasado a otro (Grok 351): bajado a mano o fusionado, choca.
--     Quién: los mismos de inv_linea_resolver (owner, contador y el manager de ese local: asociar una línea pendiente es
--     completar un vacío, D6-bis). Deshacer: owner y contador cualquier lote de su local; el manager solo los suyos.
-- Candados en el orden común que fija la 228 (#462, alineado con la 217): llaves de regla «inv-regla:» (ordenadas) →
-- «inv-sync:<local>» → filas de artículos (ordenadas por id). LA 229 VA DESPUÉS DE LA 228 (guarda md5 de reasignar).
-- Toda escritura por RPC security definer con search_path fijo, rol y local; las tablas nuevas sin grant de escritura.
-- (d) Grok 350 (preexistente, 208): inv_producto_activo no miraba inv_producto_reasignacion: cualquiera con permiso
--     reactivaba un artículo fusionado (quedaba activo con el pase vigente). Ahora activar uno con un pase vigente frena
--     (22023: se vuelve con «Deshacer» del pase) y toma la fila del artículo antes de mirar (FOR UPDATE: espera a una
--     fusión en curso). Desactivar, igual que antes.
-- No toca: inv_linea_resolver, inv_compras_sincronizar, inv_producto_crear,
-- inv_producto_reasignacion_deshacer, la guarda ×3, cash_movements (ninguna función de acá lo escribe), fe_*, P&L, Edge,
-- sagrados. Reemplaza DOS funciones vivas: inv_producto_reasignar e inv_producto_activo (guarda md5 de las dos).
-- Guarda (R13): si falta la 208/218/222/224, si los cuerpos vivos de inv_producto_reasignar (el que deja la 228: 35ffa74a…),
-- inv_producto_activo (208: df6c9848…, leído en PROD el 5-dic),
-- inv_linea_resolver (208: 1f473047…; se replica su lógica y su candado) o
-- inv_producto_crear (222: la de 6, 7ccee39e…, que se llama, y la de 9, 86053293…, en la que delega) no son los esperados,
-- o si alguna función de la 229 ya existe, se para. inv_compras_sincronizar NO se mide por md5 (la 226, #459, la reemplaza;
-- orden de merge previsto 225 → 226 → 228 → 229): se exige que exista con su firma (text) y que su cuerpo vivo tome el
-- candado «inv-sync:» (chequeo estructural, como la 228), porque el orden de candados de la 229 se apoya en ese candado.
-- Las tablas se crean «si no existen»: la vuelta atrás NO borra las decisiones de las personas (§3.3 regla 2).
-- Vuelta atrás: scripts/sql/229_rollback.sql. Pruebas: scripts/sql/229_pruebas.py (batería, mutaciones, contrato y P2).

-- ── 0. Guarda ────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda229$
declare
  v_md5 text;
begin
  if to_regprocedure('public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)') is null
     or to_regclass('public.inv_producto_reasignacion') is null
     or to_regprocedure('public.inv_compras_sincronizar(text)') is null
     or to_regprocedure('public.inv_producto_crear(text,text,text,text,text,text)') is null
     or to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null then
    raise exception '229: falta la 208/218/224 (inv_producto_reasignar / inv_compras_sincronizar / inv_producto_crear): se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'inv_productos' and column_name in ('unidad_base', 'contenido_base')) <> 2 then
    raise exception '229: falta la 222 (inv_productos.unidad_base / contenido_base): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_freno_baja_articulo(uuid)') is not null
     or to_regprocedure('public.inv_producto_editar(uuid,text,text,text,boolean,text)') is not null
     or to_regprocedure('public.inv_lote_aceptar(text,jsonb,uuid)') is not null
     or to_regprocedure('public.inv_lote_deshacer(uuid,text)') is not null then
    raise exception '229: alguna función de la 229 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_md5
    from pg_proc p where p.oid = 'public.inv_producto_reasignar(uuid,uuid,boolean,text,boolean)'::regprocedure;
  if v_md5 is distinct from '35ffa74ae1e20e8d415d2586e39fe8c1' then
    raise exception '229: public.inv_producto_reasignar no es la de la 228 (md5 distinto; la 229 va DESPUÉS de la 228, #462): se para sin tocar nada';
  end if;
  -- Grok 350: se reemplaza (sección 4); cuerpo vivo leído en PROD en solo lectura el 5-dic = el de la 208
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_md5
    from pg_proc p where p.oid = 'public.inv_producto_activo(uuid,boolean)'::regprocedure;
  if v_md5 is distinct from 'df6c9848adeda356ef9fc1fa5f13f2a2' then
    raise exception '229: public.inv_producto_activo no es la de la 208 (md5 distinto): se para sin tocar nada';
  end if;
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_md5
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'inv_linea_resolver';
  if v_md5 is distinct from '1f4730478c63670d7fa1d198bd76d255' then
    raise exception '229: public.inv_linea_resolver no es la de la 208 (md5 distinto; su lógica y su candado se replican): se para sin tocar nada';
  end if;
  -- estructural (no md5: la 226 la reemplaza): una sola, con la firma (text), y su cuerpo toma «inv-sync:»
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'inv_compras_sincronizar'
         and p.oid = 'public.inv_compras_sincronizar(text)'::regprocedure
         and position('hashtextextended(''inv-sync:''' in p.prosrc) > 0) <> 1
     or (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'inv_compras_sincronizar') <> 1 then
    raise exception '229: public.inv_compras_sincronizar ya no toma el candado inv-sync: (o cambió su firma): se para sin tocar nada';
  end if;
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_md5
    from pg_proc p where p.oid = 'public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure;
  if v_md5 is distinct from '7ccee39ebe3bf25e84ee75a9ce52d8d8' then
    raise exception '229: public.inv_producto_crear no es la de la 222 (md5 distinto): se para sin tocar nada';
  end if;
  -- la de 6 delega en la de 9 (222, con contenido): también se mide (prod 4-dic: 86053293…)
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_md5
    from pg_proc p where p.oid = to_regprocedure('public.inv_producto_crear(text,text,text,text,text,text,text,numeric,text)');
  if v_md5 is distinct from '86053293231e9e7440d7ebf311ed4565' then
    raise exception '229: public.inv_producto_crear de 9 argumentos no es la de la 222 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda229$;

-- ── 1. Editar un artículo ────────────────────────────────────────────────────────────────────────────────────
-- inventariable: si el artículo se cuenta en el inventario físico. Default true (como hoy: todo cuenta). Lo escribe SOLO
-- inv_producto_editar; lo leerá el conteo (PR 14).
alter table public.inv_productos add column if not exists inventariable boolean not null default true;

create table if not exists public.inv_producto_edicion (
  id          uuid        primary key default gen_random_uuid(),
  location_id text        not null references public.locations (id),
  producto_id uuid        not null references public.inv_productos (id),
  antes       jsonb       not null check (jsonb_typeof(antes) = 'object'),
  despues     jsonb       not null check (jsonb_typeof(despues) = 'object' and despues <> '{}'::jsonb),
  nota        text        check (nota is null or length(nota) <= 500),
  por         uuid        not null,
  rol         text        not null,
  en          timestamptz not null default now()
);
create index if not exists inv_producto_edicion_producto_idx on public.inv_producto_edicion (producto_id, en desc);
comment on table public.inv_producto_edicion is
  'Mig 229 (ítem 42). Bitácora de «Editar artículo»: qué campos cambiaron (antes → después), nota, quién y cuándo. Solo inserta. La escribe SOLO inv_producto_editar.';

-- solo inserta (no se edita, no se borra, no se vacía)
create or replace function public._inv_bitacora_solo_inserta()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception '%: la bitácora solo inserta', tg_table_name using errcode = '42501';
end;
$function$;
revoke all on function public._inv_bitacora_solo_inserta() from public, anon, authenticated;
drop trigger if exists trg_inv_producto_edicion_inmutable on public.inv_producto_edicion;
create trigger trg_inv_producto_edicion_inmutable before update or delete on public.inv_producto_edicion
  for each row execute function public._inv_bitacora_solo_inserta();
drop trigger if exists trg_inv_producto_edicion_sin_truncate on public.inv_producto_edicion;
create trigger trg_inv_producto_edicion_sin_truncate before truncate on public.inv_producto_edicion
  for each statement execute function public._inv_bitacora_solo_inserta();

alter table public.inv_producto_edicion enable row level security;
drop policy if exists inv_producto_edicion_leer on public.inv_producto_edicion;
create policy inv_producto_edicion_leer on public.inv_producto_edicion
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
revoke all on table public.inv_producto_edicion from public, anon, authenticated;
grant select on table public.inv_producto_edicion to authenticated;

-- null = no cambia. → { resultado: 'editado', id, cambios } | { resultado: 'sin_cambios', id }
create function public.inv_producto_editar(p_id uuid, p_nombre text, p_area text, p_categoria text, p_inventariable boolean,
                                           p_nota text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid    uuid := auth.uid();
  v_rol    text := public._fe_rol_compras();
  v_nota   text := nullif(btrim(coalesce(p_nota, '')), '');
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  p        public.inv_productos%rowtype;
  v_antes  jsonb := '{}';
  v_desp   jsonb := '{}';
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Editar un artículo lo hace el dueño o el contador' using errcode = '42501';
  end if;
  select * into p from public.inv_productos x where x.id = p_id for update;
  if not found then
    raise exception 'inv_producto_editar: no existe ese artículo' using errcode = '22023';
  end if;
  if not public._fe_puede_local(p.location_id) then
    raise exception 'Ese artículo no es de tu local' using errcode = '42501';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  if p_nombre is not null then
    if v_nombre is null or length(v_nombre) < 2 or length(v_nombre) > 120 then
      raise exception 'El nombre tiene que tener de 2 a 120 caracteres' using errcode = '22023';
    end if;
    if v_nombre is distinct from p.nombre then
      if exists (select 1 from public.inv_productos x
                  where x.location_id = p.location_id and x.id <> p.id and lower(btrim(x.nombre)) = lower(v_nombre)) then
        raise exception 'Ya hay un producto con ese nombre en este local' using errcode = '22023';
      end if;
      v_antes := v_antes || jsonb_build_object('nombre', p.nombre);
      v_desp := v_desp || jsonb_build_object('nombre', v_nombre);
    end if;
  end if;
  if p_area is not null then
    if p_area not in ('barra', 'cocina', 'sushi', 'salon', 'general') then
      raise exception 'Falta el área del producto' using errcode = '22023';
    end if;
    if p_area <> p.area then
      v_antes := v_antes || jsonb_build_object('area', p.area);
      v_desp := v_desp || jsonb_build_object('area', p_area);
    end if;
  end if;
  if p_categoria is not null then
    if p_categoria not in ('alimentos', 'licores', 'cervezas', 'vinos', 'bebidas_sin_alcohol', 'insumos') then
      raise exception 'Falta la categoría del producto' using errcode = '22023';
    end if;
    if p_categoria <> p.categoria then
      v_antes := v_antes || jsonb_build_object('categoria', p.categoria);
      v_desp := v_desp || jsonb_build_object('categoria', p_categoria);
    end if;
  end if;
  if p_inventariable is not null and p_inventariable <> p.inventariable then
    v_antes := v_antes || jsonb_build_object('inventariable', p.inventariable);
    v_desp := v_desp || jsonb_build_object('inventariable', p_inventariable);
  end if;
  if v_desp = '{}'::jsonb then
    return jsonb_build_object('resultado', 'sin_cambios', 'id', p.id);
  end if;
  update public.inv_productos x
     set nombre = coalesce(v_desp ->> 'nombre', x.nombre),
         area = coalesce(v_desp ->> 'area', x.area),
         categoria = coalesce(v_desp ->> 'categoria', x.categoria),
         inventariable = coalesce((v_desp ->> 'inventariable')::boolean, x.inventariable),
         actualizado_en = now()
   where x.id = p.id;
  insert into public.inv_producto_edicion (location_id, producto_id, antes, despues, nota, por, rol)
  values (p.location_id, p.id, v_antes, v_desp, v_nota, v_uid, v_rol);
  return jsonb_build_object('resultado', 'editado', 'id', p.id, 'cambios', v_desp);
end;
$function$;
revoke all on function public.inv_producto_editar(uuid, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.inv_producto_editar(uuid, text, text, text, boolean, text) to authenticated;

-- ── 2. Fusionar = inv_producto_reasignar (224 + 228) + gancho I17 ───────────────────────────────────────────────────
-- I17 (SPEC-flujo-compras-stock §2.7): «no fusionar/desactivar un artículo con conteos o salidas vivas». Devuelve el
-- motivo del freno (texto para la persona) o null. HOY siempre null: todavía no existen conteos (PR 14) ni salidas
-- (PR 18). El PR 18 la reemplaza con guarda md5 de este cuerpo. Sin grant: la llaman solo funciones security definer.
create function public._inv_freno_baja_articulo(p_producto uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $function$
  select null::text
$function$;
revoke all on function public._inv_freno_baja_articulo(uuid) from public, anon, authenticated;

-- El MISMO cuerpo que deja la 228 (224 + freno 224-1 + orden 224-2) con tres agregados (229): v_freno, la llamada al gancho
-- y el freno al aplicar.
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
  v_freno text;      -- 229 (I17): motivo del freno de baja del origen, o null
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
  -- 229 (I17, gancho): ¿algo frena dar de baja el origen? Hoy nada (null); el PR 18 lo llena (conteos o salidas vivas)
  v_freno := public._inv_freno_baja_articulo(p_origen);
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
                              'contenido_distinto', v_cdis, 'freno', v_freno);
  end if;
  if v_freno is not null then
    raise exception 'No se puede fusionar «%»: %', o.nombre, v_freno using errcode = '22023';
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

-- ── 3. Aceptar en lote, con un deshacer ──────────────────────────────────────────────────────────────────────
create table if not exists public.inv_lote (
  id                    uuid        primary key default gen_random_uuid(),
  location_id           text        not null references public.locations (id),
  op                    uuid        not null,
  -- por línea: { i, linea, proveedor, llave, tabla ('producto'|'cuenta'), regla (la nueva), producto_id, factor, cuenta,
  --             previa: { tabla, id } | null, movimientos: [{ id, estado, motivo_estado, estado_por, estado_en }] }
  items                 jsonb       not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 200),
  productos_creados     uuid[]      not null default '{}',
  productos_reactivados uuid[]      not null default '{}',
  resultado             jsonb       not null default '{}'::jsonb,
  por                   uuid        not null,
  rol                   text        not null,
  en                    timestamptz not null default now(),
  vigente               boolean     not null default true,
  deshecho_por          uuid,
  deshecho_en           timestamptz,
  nota_baja             text        check (nota_baja is null or length(nota_baja) <= 500),
  deshacer              jsonb,
  constraint inv_lote_deshecho_chk check (vigente = (deshecho_en is null) and vigente = (deshecho_por is null)
                                          and vigente = (deshacer is null))
);
create unique index if not exists inv_lote_op_uq on public.inv_lote (op);
create index if not exists inv_lote_local_idx on public.inv_lote (location_id, en desc);
comment on table public.inv_lote is
  'Mig 229 (ítem 42). «Aceptar las N sugeridas» de Por factura en una transacción: qué regla había antes de cada línea, la nueva, cómo estaban sus compras y los artículos creados. Solo inserta; lo único que cambia después es «deshecho» (una vez, con el resultado). La escriben SOLO inv_lote_aceptar e inv_lote_deshacer.';

create or replace function public._inv_lote_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'inv_lote: la bitácora no se borra' using errcode = '42501';
  end if;
  if not (old.vigente and not new.vigente)
     or (to_jsonb(new) - array['vigente', 'deshecho_por', 'deshecho_en', 'nota_baja', 'deshacer'])
        is distinct from (to_jsonb(old) - array['vigente', 'deshecho_por', 'deshecho_en', 'nota_baja', 'deshacer']) then
    raise exception 'inv_lote: solo se marca deshecho, una vez' using errcode = '42501';
  end if;
  return new;
end;
$function$;
revoke all on function public._inv_lote_inmutable() from public, anon, authenticated;
drop trigger if exists trg_inv_lote_inmutable on public.inv_lote;
create trigger trg_inv_lote_inmutable before update or delete on public.inv_lote
  for each row execute function public._inv_lote_inmutable();
drop trigger if exists trg_inv_lote_sin_truncate on public.inv_lote;
create trigger trg_inv_lote_sin_truncate before truncate on public.inv_lote
  for each statement execute function public._inv_lote_inmutable();

alter table public.inv_lote enable row level security;
drop policy if exists inv_lote_leer on public.inv_lote;
create policy inv_lote_leer on public.inv_lote
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));
revoke all on table public.inv_lote from public, anon, authenticated;
grant select on table public.inv_lote to authenticated;

-- p_items: [{ linea, proveedor, codigo, cabys, detalle, unidad, destino: 'producto'|'cuenta'|'nuevo', producto_id, factor,
--            cuenta, nuevo: { nombre, unidad, area, categoria, cuenta } }] — lo mismo que recibe inv_linea_resolver por
-- línea (código, CABYS, detalle y unidad tal cual los trae la cola; la llave se calcula acá).
-- → { resultado: 'aceptado', id, hechas, ya_estaban, creados, reactivados, movimientos, a_confirmar, sincronizado }
--   | { resultado: 'ya_estaba', id, … } (mismo op) | { resultado: 'sin_cambios', ya_estaban } (todo ya estaba así)
create function public.inv_lote_aceptar(p_local text, p_items jsonb, p_op uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid    uuid := auth.uid();
  v_rol    text := public._fe_rol_compras();
  it       jsonb;
  v_i      int := 0;
  v_prov   text;
  v_uni    text;
  v_llave  text;
  v_dest   text;
  v_prod   uuid;
  v_factor numeric;
  v_cuenta text;
  v_prev   record;
  v_movs   jsonb;
  v_nueva  uuid;
  v_items  jsonb := '[]';
  v_creados uuid[] := '{}';
  v_reac   uuid[] := '{}';
  v_ya     int := 0;
  v_llaves text[] := '{}';
  v_hay    text[] := '{}';
  v_k      text;
  v_cids   uuid[];   -- ronda 8 (rendimiento)
  v_nu     jsonb;
  v_nom    text;
  v_p      public.inv_productos%rowtype;
  v_c      jsonb;
  v_sync   jsonb;
  v_id     uuid;
  v_mov    int;
  v_conf   int;
  v_res    jsonb;
  l        public.inv_lote%rowtype;
begin
  if v_rol is null or p_local is null or not public._fe_puede_local(p_local) then
    raise exception 'Solo owner, contador y el manager de ese local asocian líneas' using errcode = '42501';
  end if;
  if p_op is null then
    raise exception 'inv_lote_aceptar: falta el identificador de la operación' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'El lote tiene que traer de 1 a 200 líneas' using errcode = '22023';
  end if;
  -- reintento sin señal: el mismo op devuelve lo que ya se hizo
  perform pg_advisory_xact_lock(hashtextextended('inv-lote:' || p_op::text, 229));
  select * into l from public.inv_lote x where x.op = p_op;
  if found then
    if l.location_id <> p_local or l.por is distinct from v_uid then
      raise exception 'inv_lote_aceptar: esa operación ya se usó para otra cosa' using errcode = '22023';
    end if;
    return l.resultado || jsonb_build_object('resultado', 'ya_estaba', 'id', l.id);
  end if;
  -- llaves (como inv_linea_resolver) y candados en orden: los mismos que toma el resolver, uno por línea
  for it in select value from jsonb_array_elements(p_items) loop
    v_prov := nullif(btrim(coalesce(it ->> 'proveedor', '')), '');
    if v_prov is null then
      raise exception 'inv_lote_aceptar: falta el proveedor' using errcode = '22023';
    end if;
    v_llave := public._inv_llave(it ->> 'codigo', it ->> 'cabys', it ->> 'detalle', coalesce(public._inv_norm(it ->> 'unidad'), 's/u'));
    v_k := 'inv-regla:' || p_local || '|' || v_prov || '|' || v_llave;
    if v_llave is null or v_k = any (v_llaves) then
      raise exception 'Dos líneas del lote son la misma (mismo proveedor y llave): se aceptan una vez' using errcode = '22023';
    end if;
    v_llaves := v_llaves || v_k;
  end loop;
  foreach v_k in array array(select x from unnest(v_llaves) x order by x) loop
    perform pg_advisory_xact_lock(hashtextextended(v_k, 208));
  end loop;
  -- orden común de la 228 (alineado con la 217): llaves «inv-regla:» → «inv-sync:<local>» → filas de los artículos de
  -- destino que ya existen, TODAS antes de insertar ninguna regla y ordenadas por id (FOR SHARE: el modo del trigger S4).
  -- El inv_compras_sincronizar del final vuelve a pedir inv-sync, que ya tiene.
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || p_local, 208));
  perform 1 from public.inv_productos x
   where x.id in (select (e ->> 'producto_id')::uuid from jsonb_array_elements(p_items) e where e ->> 'destino' = 'producto')
   order by x.id for share;
  -- qué (proveedor, llave) tienen líneas de factura en este local. Ronda 8 (rendimiento): por proveedor y en DOS pasos SIN
  -- join entre la vista y fe_lineas (con estadísticas viejas el planificador elegía un nested loop que recorría la pkey de
  -- fe_lineas entera por cada FE: 10–13 s con 20 líneas): (1) los comprobantes de la vista (mismo filtro de siempre) y (2)
  -- sus líneas por la pkey (comprobante_id = any). Mismo resultado que la consulta de antes.
  for v_k in select distinct btrim(e ->> 'proveedor') from jsonb_array_elements(p_items) e loop
    v_cids := array(select c.id from public.fe_comprobantes_pl c where c.location_id = p_local and c.emisor_cedula = v_k);
    v_hay := v_hay || array(select distinct v_k || '|'
                                   || public._inv_llave(x.codigo_comercial, x.cabys, x.detalle, public._inv_unidad(x.unidad, x.unidad_comercial))
                              from public.fe_lineas x where x.comprobante_id = any (v_cids));
  end loop;
  for it in select value from jsonb_array_elements(p_items) loop
    v_i := v_i + 1;
    v_prov := btrim(it ->> 'proveedor');
    v_uni := coalesce(public._inv_norm(it ->> 'unidad'), 's/u');
    v_llave := public._inv_llave(it ->> 'codigo', it ->> 'cabys', it ->> 'detalle', v_uni);
    v_dest := it ->> 'destino';
    v_prod := null; v_factor := null; v_cuenta := null;
    if v_dest is null or v_dest not in ('producto', 'cuenta', 'nuevo') then
      raise exception 'inv_lote_aceptar: destino inválido (línea %)', coalesce(it ->> 'linea', v_i::text) using errcode = '22023';
    end if;
    if not (v_prov || '|' || v_llave) = any (v_hay) then
      raise exception 'No hay líneas de factura de ese proveedor con esa llave en este local (línea %)', coalesce(it ->> 'linea', v_i::text)
        using errcode = '22023';
    end if;
    if v_dest = 'nuevo' then
      v_nu := it -> 'nuevo';
      v_nom := nullif(regexp_replace(btrim(coalesce(v_nu ->> 'nombre', '')), '\s+', ' ', 'g'), '');
      select * into v_p from public.inv_productos x
       where x.location_id = p_local and v_nom is not null and lower(btrim(x.nombre)) = lower(v_nom);
      if not found then
        v_c := public.inv_producto_crear(p_local, v_nom, v_nu ->> 'unidad', v_nu ->> 'area', v_nu ->> 'categoria', v_nu ->> 'cuenta');
        v_prod := (v_c ->> 'id')::uuid;
        v_creados := v_creados || v_prod;
      elsif v_p.id = any (v_creados || v_reac) then
        -- el mismo nombre otra vez en este lote: se reusa SOLO con la misma unidad
        if v_p.unidad is distinct from v_nu ->> 'unidad' then
          raise exception '«%» ya se creó en este lote con otra unidad: elegí otro nombre o el producto a mano', v_nom using errcode = '22023';
        end if;
        v_prod := v_p.id;
      elsif not v_p.activo and v_p.unidad = v_nu ->> 'unidad' and v_p.area = v_nu ->> 'area' and v_p.categoria = v_nu ->> 'categoria'
            and v_p.cuenta_pl = v_nu ->> 'cuenta'
            -- Grok 351: la ÚLTIMA baja tiene que ser el deshacer del lote más nuevo que lo creó o reactivó (lo bajó él: no
            -- quedó en «quedan_activos», y nada lo tocó después: actualizado_en = deshecho_en, la misma transacción) y no
            -- puede estar pasado a otro artículo (fusión vigente). Bajado a mano o fusionado después → choca, como siempre.
            and not exists (select 1 from public.inv_producto_reasignacion r where r.origen_id = v_p.id and r.vigente)
            and exists (select 1 from (select g.deshecho_en, g.deshacer from public.inv_lote g
                                        where not g.vigente and g.location_id = p_local
                                          and v_p.id = any (g.productos_creados || g.productos_reactivados)
                                        order by g.deshecho_en desc, g.id desc limit 1) u
                         where u.deshecho_en = v_p.actualizado_en
                           and not coalesce(u.deshacer -> 'quedan_activos', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id', v_p.id))) then
        -- lo creó un lote que se deshizo (y nada lo bajó después): se reactiva en vez de chocar con el nombre (mismos datos)
        update public.inv_productos x set activo = true, actualizado_en = now() where x.id = v_p.id;
        v_prod := v_p.id;
        v_reac := v_reac || v_prod;
      else
        raise exception 'Ya hay un producto con ese nombre en este local' using errcode = '22023';
      end if;
      v_dest := 'producto';
    elsif v_dest = 'producto' then
      v_prod := (it ->> 'producto_id')::uuid;
    end if;
    if v_dest = 'producto' then
      if v_prod is null or not exists (select 1 from public.inv_productos x where x.id = v_prod and x.location_id = p_local and x.activo) then
        raise exception 'Elegí un producto activo de este local' using errcode = '22023';
      end if;
      v_factor := (it ->> 'factor')::numeric;
      if v_factor is null or not (v_factor > 0 and v_factor <= 100000) then
        raise exception 'El factor de conversión tiene que ser mayor que cero' using errcode = '22023';
      end if;
    else
      v_cuenta := it ->> 'cuenta';
      if v_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = v_cuenta and c.activo) then
        raise exception 'Elegí una cuenta de la lista' using errcode = '22023';
      end if;
    end if;
    -- la regla vigente de esa llave (en cualquiera de las dos tablas), como inv_linea_resolver
    select 'producto' as tabla, x.id, x.producto_id, x.factor, null::text as cuenta into v_prev
      from public.inv_linea_producto x where x.vigente and x.location_id = p_local and x.proveedor = v_prov and x.llave = v_llave;
    if not found then
      select 'cuenta' as tabla, x.id, null::uuid as producto_id, null::numeric as factor, x.cuenta_pl as cuenta into v_prev
        from public.fe_linea_cuenta x where x.vigente and x.location_id = p_local and x.proveedor = v_prov and x.llave = v_llave;
    end if;
    if v_prev.tabla is not null and v_prev.tabla = v_dest and v_prev.producto_id is not distinct from v_prod
       and v_prev.factor is not distinct from v_factor and v_prev.cuenta is not distinct from v_cuenta then
      v_ya := v_ya + 1;
      continue;
    end if;
    -- cómo estaban las compras de la regla anterior (para devolverlas tal cual)
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'estado', m.estado, 'motivo_estado', m.motivo_estado,
                                                 'estado_por', m.estado_por, 'estado_en', m.estado_en) order by m.id), '[]'::jsonb)
      into v_movs
      from public.inv_movimientos m
     where v_prev.tabla = 'producto' and m.regla_id = v_prev.id and m.estado <> 'reemplazado';
    update public.inv_linea_producto x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
     where x.vigente and x.location_id = p_local and x.proveedor = v_prov and x.llave = v_llave;
    update public.fe_linea_cuenta x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
     where x.vigente and x.location_id = p_local and x.proveedor = v_prov and x.llave = v_llave;
    if v_dest = 'producto' then
      insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                             producto_id, factor, creado_por, creado_rol)
      values (p_local, v_prov, v_llave, nullif(btrim(coalesce(it ->> 'codigo', '')), ''), nullif(btrim(coalesce(it ->> 'cabys', '')), ''),
              public._inv_norm(it ->> 'detalle'), v_uni, v_prod, v_factor, v_uid, v_rol)
      returning id into v_nueva;
    else
      insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad,
                                          cuenta_pl, creado_por, creado_rol)
      values (p_local, v_prov, v_llave, nullif(btrim(coalesce(it ->> 'codigo', '')), ''), nullif(btrim(coalesce(it ->> 'cabys', '')), ''),
              public._inv_norm(it ->> 'detalle'), v_uni, v_cuenta, v_uid, v_rol)
      returning id into v_nueva;
    end if;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'i', v_i, 'linea', it -> 'linea', 'proveedor', v_prov, 'llave', v_llave, 'tabla', v_dest, 'regla', v_nueva,
      'producto_id', v_prod, 'factor', v_factor, 'cuenta', v_cuenta,
      'previa', case when v_prev.tabla is not null then jsonb_build_object('tabla', v_prev.tabla, 'id', v_prev.id) end,
      'movimientos', v_movs));
  end loop;
  if jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('resultado', 'sin_cambios', 'hechas', 0, 'ya_estaban', v_ya);
  end if;
  -- UNA sincronización para todo el lote (inv_linea_resolver la corre por cada línea)
  v_sync := public.inv_compras_sincronizar(p_local);
  select count(*) filter (where m.estado <> 'reemplazado'), count(*) filter (where m.estado = 'a_confirmar')
    into v_mov, v_conf
    from public.inv_movimientos m
   where m.regla_id in (select (x ->> 'regla')::uuid from jsonb_array_elements(v_items) x where x ->> 'tabla' = 'producto');
  v_res := jsonb_build_object('hechas', jsonb_array_length(v_items), 'ya_estaban', v_ya, 'creados', cardinality(v_creados),
                              'reactivados', cardinality(v_reac), 'movimientos', v_mov, 'a_confirmar', v_conf);
  insert into public.inv_lote (location_id, op, items, productos_creados, productos_reactivados, resultado, por, rol)
  values (p_local, p_op, v_items, v_creados, v_reac, v_res, v_uid, v_rol)
  returning id into v_id;
  return v_res || jsonb_build_object('resultado', 'aceptado', 'id', v_id, 'sincronizado', v_sync);
end;
$function$;
revoke all on function public.inv_lote_aceptar(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.inv_lote_aceptar(text, jsonb, uuid) to authenticated;

-- → { resultado: 'deshecho', id, deshechas, tocadas: [{ i, linea, motivo }], fuera, desactivados, quedan_activos, sincronizado }
--   | { resultado: 'ya_estaba', id }
create function public.inv_lote_deshacer(p_id uuid, p_nota text)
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
  g       public.inv_lote%rowtype;
  it      jsonb;
  m       jsonb;
  v_k     text;
  v_vig   boolean;
  v_act   boolean;
  v_n     int;
  v_nm    int;
  v_hechas int := 0;
  v_fuera int := 0;
  v_toc   jsonb := '[]';
  v_p     uuid;
  v_freno text;
  v_des   uuid[] := '{}';
  v_quedan jsonb := '[]';
  v_sync  jsonb;
  v_res   jsonb;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y el manager de ese local deshacen un lote' using errcode = '42501';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  select * into g from public.inv_lote x where x.id = p_id;
  if not found then
    raise exception 'Ese lote no existe' using errcode = '22023';
  end if;
  if not public._fe_puede_local(g.location_id) then
    raise exception 'Ese lote no es de tu local' using errcode = '42501';
  end if;
  if v_rol not in ('owner', 'contador') and g.por is distinct from v_uid then
    raise exception 'El manager deshace solo los lotes que aceptó él' using errcode = '42501';
  end if;
  -- candados en el orden común de la 228 (y de la 217): llaves → inv-sync → filas de los artículos
  for v_k in select distinct 'inv-regla:' || g.location_id || '|' || (x ->> 'proveedor') || '|' || (x ->> 'llave')
               from jsonb_array_elements(g.items) x order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(v_k, 208));
  end loop;
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));
  -- los artículos que el lote creó o reactivó y los de las reglas anteriores (I14 los mira), ordenados por id
  perform 1 from public.inv_productos p
   where p.id = any (g.productos_creados || g.productos_reactivados)
      or p.id in (select x.producto_id from public.inv_linea_producto x
                   where x.id in (select (i -> 'previa' ->> 'id')::uuid from jsonb_array_elements(g.items) i
                                   where i -> 'previa' ->> 'tabla' = 'producto'))
   order by p.id for update;
  select * into g from public.inv_lote x where x.id = p_id for update;
  if not g.vigente then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', p_id);
  end if;
  for it in select value from jsonb_array_elements(g.items) loop
    -- ¿la regla del lote sigue vigente? Si alguien la cambió después, esa línea no se toca (no se pisa lo posterior)
    if it ->> 'tabla' = 'producto' then
      select x.vigente into v_vig from public.inv_linea_producto x where x.id = (it ->> 'regla')::uuid;
    else
      select x.vigente into v_vig from public.fe_linea_cuenta x where x.id = (it ->> 'regla')::uuid;
    end if;
    if v_vig is not true then
      v_toc := v_toc || jsonb_build_array(jsonb_build_object('i', it -> 'i', 'linea', it -> 'linea', 'motivo', 'cambio_despues'));
      continue;
    end if;
    -- I14: la anterior no vuelve a un artículo que hoy está inactivo
    if it -> 'previa' ->> 'tabla' = 'producto' then
      select p.activo into v_act from public.inv_linea_producto x join public.inv_productos p on p.id = x.producto_id
       where x.id = (it -> 'previa' ->> 'id')::uuid;
      if v_act is not true then
        v_toc := v_toc || jsonb_build_array(jsonb_build_object('i', it -> 'i', 'linea', it -> 'linea', 'motivo', 'articulo_inactivo'));
        continue;
      end if;
    end if;
    -- 1. la regla del lote sale y sus compras dejan de contar
    if it ->> 'tabla' = 'producto' then
      update public.inv_linea_producto x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
       where x.id = (it ->> 'regla')::uuid and x.vigente;
      update public.inv_movimientos x set estado = 'reemplazado', motivo_estado = 'lote_deshecho', estado_por = v_uid, estado_en = now()
       where x.regla_id = (it ->> 'regla')::uuid and x.estado <> 'reemplazado';
      get diagnostics v_n = row_count;
      v_fuera := v_fuera + v_n;
    else
      update public.fe_linea_cuenta x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
       where x.id = (it ->> 'regla')::uuid and x.vigente;
    end if;
    -- 2. la anterior vuelve (la misma fila)
    if it -> 'previa' ->> 'tabla' = 'producto' then
      update public.inv_linea_producto x set vigente = true, reemplazado_por = null, reemplazado_en = null
       where x.id = (it -> 'previa' ->> 'id')::uuid and not x.vigente;
      get diagnostics v_n = row_count;
    elsif it -> 'previa' ->> 'tabla' = 'cuenta' then
      update public.fe_linea_cuenta x set vigente = true, reemplazado_por = null, reemplazado_en = null
       where x.id = (it -> 'previa' ->> 'id')::uuid and not x.vigente;
      get diagnostics v_n = row_count;
    else
      v_n := 1;
    end if;
    if v_n <> 1 then
      raise exception 'No se pudo devolver la asociación anterior de la línea %: no se tocó nada', coalesce(it ->> 'linea', it ->> 'i')
        using errcode = '22023';
    end if;
    -- 3. sus compras vuelven al estado que tenían (mismas filas; también lo confirmado a mano)
    v_nm := 0;
    for m in select value from jsonb_array_elements(coalesce(it -> 'movimientos', '[]'::jsonb)) loop
      update public.inv_movimientos x
         set estado = m ->> 'estado', motivo_estado = m ->> 'motivo_estado',
             estado_por = (m ->> 'estado_por')::uuid, estado_en = (m ->> 'estado_en')::timestamptz
       where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado'
         and not exists (select 1 from public.inv_movimientos o where o.origen_linea = x.origen_linea and o.estado <> 'reemplazado');
      get diagnostics v_n = row_count;
      v_nm := v_nm + v_n;
    end loop;
    if v_nm <> jsonb_array_length(coalesce(it -> 'movimientos', '[]'::jsonb)) then
      raise exception 'No se pudieron devolver las compras de la línea %: no se tocó nada', coalesce(it ->> 'linea', it ->> 'i')
        using errcode = '22023';
    end if;
    v_hechas := v_hechas + 1;
  end loop;
  -- 4. lo que llegó entre medio se acomoda con el mecanismo de siempre
  v_sync := public.inv_compras_sincronizar(g.location_id);
  -- 5. los artículos que creó (o reactivó) el lote vuelven a inactivo si nada vigente apunta a ellos (I14) y si el gancho
  --    de I17 no lo frena; si no, quedan activos y se dice por qué
  foreach v_p in array g.productos_creados || g.productos_reactivados loop
    v_freno := public._inv_freno_baja_articulo(v_p);
    if exists (select 1 from public.inv_linea_producto x where x.vigente and x.producto_id = v_p) then
      v_quedan := v_quedan || jsonb_build_array(jsonb_build_object('id', v_p, 'motivo', 'tiene_asociaciones'));
    elsif v_freno is not null then
      v_quedan := v_quedan || jsonb_build_array(jsonb_build_object('id', v_p, 'motivo', v_freno));
    else
      update public.inv_productos x set activo = false, actualizado_en = now() where x.id = v_p and x.activo;
      get diagnostics v_n = row_count;
      if v_n = 1 then   -- cuenta solo los que pasaron de activo a inactivo (uno ya inactivo no se «desactiva»)
        v_des := v_des || v_p;
      end if;
    end if;
  end loop;
  v_res := jsonb_build_object('deshechas', v_hechas, 'tocadas', v_toc, 'fuera', v_fuera, 'desactivados', cardinality(v_des),
                              'quedan_activos', v_quedan);
  update public.inv_lote x set vigente = false, deshecho_por = v_uid, deshecho_en = now(), nota_baja = v_nota, deshacer = v_res
   where x.id = p_id;
  return v_res || jsonb_build_object('resultado', 'deshecho', 'id', p_id, 'sincronizado', v_sync);
end;
$function$;
revoke all on function public.inv_lote_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.inv_lote_deshacer(uuid, text) to authenticated;

-- ── 4. Grok 350: activar un artículo pasado a otro (fusión vigente) frena ───────────────────────────────────────
-- Cuerpo de la 208 + lo marcado «229». Misma firma, mismos permisos.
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
