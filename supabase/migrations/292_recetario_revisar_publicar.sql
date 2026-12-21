-- ╔═══════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 292 · Recetario PR 3 — esquema de «revisar y publicar» (revisión del jefe, publicar, retiro, lote) ║
-- ╚═══════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md §5 PR 3 (§2.1, §2.2, §2.8, §3.2–3.7, §4, §7, §10), con las
-- decisiones del dueño del 20-dic: D-RC-1 (a) el jefe revisa en la app/tablet · D-RC-2 (a) publican dueño y contador ·
-- D-RC-3 (a) se publica con faltantes · D-RC-4 (a) la primera versión vale hacia atrás y, al corregir, «corrige un error»
-- (retiro) o «cambia desde». Sin pantalla: la usan los PR 4 (pantalla del jefe) y 5 (Para publicar).
--
-- Lo que crea (RLS prendida, sin políticas ni grants: todo por funciones; NINGUNA columna de plata, RC-1):
--   · N1 inv_receta_propuestas: la revisión de un jefe sobre una ficha (id del aparato = reintento seguro), sobre qué
--     contenido se revisó (versión + huella), el contenido propuesto (líneas y rinde con la forma de la 246), la acción,
--     el estado (abierta · enviada · publicada · devuelta · descartada), quién (empleado, aparato o perfil), quién la
--     resolvió, el motivo de devolución, la versión que quedó publicada y el lote. Una sola abierta por ficha y local.
--   · N2 inv_receta_retiros: «esta versión publicada no vale» (deshacer · corrige un error → corregida_por). No borra
--     historia: la versión sigue en la tabla de la 246. Solo inserta; lo único que cambia es «anulado por / cuándo».
--   · N5 inv_receta_lotes: un lote que se puede deshacer (id del cliente = reintento seguro), con qué hizo cada fila.
--   · _recetario_vigente(receta, local, día): la ÚNICA definición de qué versión vale un día (§3.3 punto 1).
--   · Jefe (aparato con credencial o sesión; solo jefe vigente del área en ese local; lista blanca sin plata):
--     recetario_jefe_fichas, recetario_jefe_guardar, recetario_jefe_enviar.
--   · Gerencia: recetario_propuestas (owner, contador, manager de su local: leer), recetario_propuestas_publicar y
--     recetario_propuesta_devolver (owner y contador, D-RC-2), inv_receta_lote_deshacer (quien lo hizo; owner y
--     contador, cualquiera de su local).
--   · D-RC-2: cambia UNA línea de permiso en tres funciones de la 246 (_recetario_puede_escribir, recetario_insumo_guardar,
--     recetario_receta_guardar), con guarda md5 del cuerpo vivo (R13): el contador escribe y publica como el owner, y
--     crea insumos y recetas (cambiar uno del glosario o la identidad de una receta sigue siendo solo del owner).
--     Como _recetario_puede_escribir lo usan también recetario_local_activar y las políticas del bucket de fotos, el
--     contador además puede prender/apagar recetas por local y subir/borrar fotos (no la de una versión publicada).
--
-- Publicar pasa por recetario_version_guardar + recetario_version_publicar (246) tal cual: la versión publicada sigue
-- inmutable (disparador de la 246), la huella deduplica y el autor de la versión es quien publica (el jefe no tiene
-- usuario: queda en la propuesta). La 246 no conoce el retiro: TODA lectura nueva pasa por _recetario_vigente.
--
-- Decisiones propias (van al PR):
--   · Publica a la BASE de la marca (las fichas importadas son de la base). Publicar una variante de local desde una
--     propuesta queda para cuando haga falta (el manager publica su variante por la 246, como hoy).
--   · Publica una propuesta de acción «así lo hacemos» o «se compra hecha». «No se hace más» y «pasar al dueño» no
--     publican: se resuelven con «devolver» o «descartar» (desactivar la receta sigue siendo del owner, 246).
--   · Cada propuesta del lote va en su subtransacción: una que la 246 rechaza (alérgenos, ciclo) queda «error» con su
--     motivo y el resto sigue. Todo el lote es UNA transacción y UN registro en inv_receta_lotes.
--   · El borrador importado (248) que nadie tocó (huella = la que dejó el importador) se descarta al publicar esa ficha.
--     Si quien publica tiene otro borrador propio de esa ficha, esa fila no se publica («tenés un borrador propio») para
--     no pisar trabajo a mano.
--   · Un retiro por «corrige un error» apunta a la versión que valía HOY (después de seguir sus correcciones).
--   · Deshacer un lote: retira (deshacer) lo que el lote publicó, anula los retiros que el lote creó, vuelve a poner los
--     que el lote anuló y devuelve las propuestas a «enviada». Si después se publicó otra versión de esa ficha, o alguien
--     ya la retiró, esa fila no se toca y se informa («cambiado_despues»). Vale 30 días.
--   · La tablet sin jefe elegido solo recibe la lista de jefes (las recetas son secreto del negocio, §3.6).
--
-- No toca: Caja ni cash_movements (I5), sagrados, cierres, inv_movimientos, inv_stock, el importador 248, la encuesta
-- 280, conteos. No usa pg_net. Vuelta atrás: scripts/sql/292_rollback.sql. Pruebas, mutaciones y P2:
-- scripts/sql/292_pruebas.sql (+ .py).

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda292$
declare v_mal text;
begin
  if to_regprocedure('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)') is null
     or to_regprocedure('public.recetario_version_publicar(uuid,timestamptz)') is null
     or to_regprocedure('public._recetario_huella(uuid)') is null or to_regclass('public.inv_receta_importacion') is null then
    raise exception '292: falta la 246/248 (recetario): se para sin tocar nada';
  end if;
  if to_regprocedure('public._inv_aparato(text)') is null or to_regprocedure('public._inv_conteo_empleados(text)') is null
     or to_regclass('public.inv_jefes_area') is null or to_regprocedure('public._recetario_area_jefe(text)') is null
     or to_regprocedure('public._recetario_prioridad(text)') is null or to_regclass('public.inv_receta_preguntas') is null then
    raise exception '292: falta la 244 o la 280 (aparatos, jefes, encuesta): se para sin tocar nada';
  end if;
  if to_regclass('public.inv_receta_propuestas') is not null or to_regclass('public.inv_receta_retiros') is not null
     or to_regclass('public.inv_receta_lotes') is not null
     or to_regprocedure('public._recetario_vigente(uuid,text,date)') is not null then
    raise exception '292: lo de la 292 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version = '292') then
    raise exception '292: la 292 ya está en el ledger: se para sin tocar nada';
  end if;
  -- R13: las tres de la 246 que cambian (una línea de permiso, D-RC-2) tienen que ser las del repo (= staging, 20-dic)
  select string_agg(x.f, ', ') into v_mal
    from (values ('public._recetario_puede_escribir(text)', '02ac71bf2a3d85e60cc568bc6d50d0d7'),
                 ('public.recetario_insumo_guardar(uuid,text,text,text[],boolean)', 'fa0cee06e7d5188b37d5aa566d96440d'),
                 ('public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)', 'ea93ebe426dc361cbb0d454d6705f086')) x(f, h)
    left join pg_proc p on p.oid = to_regprocedure(x.f)
   where p.oid is null or md5(p.prosrc) <> x.h or not p.prosecdef;
  if v_mal is not null then
    raise exception '292: cambió alguna función de la 246 que se reemplaza (%): se para sin tocar nada', v_mal;
  end if;
end $guarda292$;

-- ── 1. Tablas ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_receta_lotes (
  id                 uuid        primary key,                       -- lo pone el cliente: un reintento no duplica
  location_id        text        not null references public.locations (id),
  tipo               text        not null check (tipo in ('publicar', 'venta', 'ingredientes')),  -- venta/ingredientes: PR 6
  filas              jsonb       not null default '[]' check (jsonb_typeof(filas) = 'array'),     -- qué hizo cada fila
  resultado          jsonb,
  hecho_por          uuid        not null references auth.users (id),
  hecho_en           timestamptz not null default now(),
  deshecho_por       uuid        references auth.users (id),
  deshecho_en        timestamptz,
  deshacer_resultado jsonb,
  check ((deshecho_por is null) = (deshecho_en is null))
);
create index inv_receta_lotes_local_idx on public.inv_receta_lotes (location_id, hecho_en desc);

create table public.inv_receta_retiros (
  id             uuid        primary key default gen_random_uuid(),
  version_id     uuid        not null references public.inv_receta_versiones (id),
  motivo         text        not null check (motivo in ('deshacer', 'corrige_error')),
  corregida_por  uuid        references public.inv_receta_versiones (id),
  lote_id        uuid        references public.inv_receta_lotes (id),
  hecho_por      uuid        not null references auth.users (id),
  hecho_en       timestamptz not null default now(),
  anulado_por    uuid        references auth.users (id),
  anulado_en     timestamptz,
  check ((motivo = 'corrige_error') = (corregida_por is not null)),
  check (corregida_por is distinct from version_id),
  check ((anulado_por is null) = (anulado_en is null))
);
create unique index inv_receta_retiros_vigente_uq on public.inv_receta_retiros (version_id) where anulado_en is null;
create index inv_receta_retiros_lote_idx on public.inv_receta_retiros (lote_id) where lote_id is not null;

create table public.inv_receta_propuestas (
  id                 uuid        primary key,                       -- lo pone el aparato: un reintento no duplica
  receta_id          uuid        not null references public.inv_recetas (id),
  location_id        text        not null references public.locations (id),
  area               text        not null check (area in ('barra', 'cocina')),       -- área del jefe (sushi = cocina)
  sobre_version      uuid        references public.inv_receta_versiones (id) on delete set null,  -- el borrador importado se descarta al publicar
  sobre_huella       text,
  contenido          jsonb       not null default '{}' check (jsonb_typeof(contenido) = 'object'),
  accion             text        not null check (accion in ('asi_lo_hacemos', 'no_se_hace_mas', 'se_compra_hecha', 'pasar_al_dueno')),
  estado             text        not null default 'abierta'
                                 check (estado in ('abierta', 'enviada', 'publicada', 'devuelta', 'descartada')),
  empleado_id        uuid        references public.employees (id),  -- quién la empezó
  aparato_id         uuid        references public.inv_dispositivos (id),
  perfil_id          uuid        references auth.users (id),
  ultimo_empleado_id uuid        references public.employees (id),  -- quién la tocó por última vez
  revisores          uuid[]      not null default '{}',             -- todos los empleados que la tocaron (RC-11)
  revisores_perfil   uuid[]      not null default '{}',             -- todos los perfiles que la tocaron (RC-11)
  creado_en          timestamptz not null default now(),
  actualizado_en     timestamptz not null default now(),
  enviado_en         timestamptz,
  resuelto_por       uuid        references auth.users (id),
  resuelto_en        timestamptz,
  motivo_devolucion  text        check (motivo_devolucion is null or length(motivo_devolucion) between 1 and 200),
  version_publicada  uuid        references public.inv_receta_versiones (id),
  lote_id            uuid        references public.inv_receta_lotes (id),
  check (aparato_id is not null or perfil_id is not null),
  check ((estado = 'publicada') = (version_publicada is not null))
);
create unique index inv_receta_propuestas_abierta_uq on public.inv_receta_propuestas (receta_id, location_id)
  where estado in ('abierta', 'enviada', 'devuelta');
create index inv_receta_propuestas_local_idx on public.inv_receta_propuestas (location_id, estado);

-- Candados: una propuesta publicada no cambia de contenido; ninguna se borra. Un retiro solo se anula. Un lote solo
-- cambia al deshacerse (una vez). Nada se vacía.
create function public._recetario_propuesta_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'inv_receta_propuestas: una revisión no se borra (se descarta)' using errcode = '42501';
  end if;
  if old.estado = 'publicada' and (new.contenido, new.accion, new.receta_id, new.location_id, new.sobre_huella)
                                  is distinct from (old.contenido, old.accion, old.receta_id, old.location_id, old.sobre_huella) then
    raise exception 'inv_receta_propuestas: una revisión publicada no cambia (se manda otra)' using errcode = '42501';
  end if;
  return new;
end $$;
create function public._recetario_retiro_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' or old.anulado_en is not null or new.anulado_en is null
     or (new.version_id, new.motivo, new.corregida_por, new.lote_id, new.hecho_por, new.hecho_en)
        is distinct from (old.version_id, old.motivo, old.corregida_por, old.lote_id, old.hecho_por, old.hecho_en) then
    raise exception 'inv_receta_retiros: un retiro no se borra ni se cambia (solo se anula, una vez)' using errcode = '42501';
  end if;
  return new;
end $$;
create function public._recetario_lote_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'inv_receta_lotes: un lote no se borra' using errcode = '42501';
  end if;
  if old.deshecho_en is not null
     or ((new.filas, new.tipo, new.location_id, new.hecho_por, new.hecho_en) is distinct from (old.filas, old.tipo, old.location_id, old.hecho_por, old.hecho_en)
         and old.resultado is not null) then
    raise exception 'inv_receta_lotes: un lote cerrado solo cambia al deshacerse, una vez' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._recetario_propuesta_candado() from public, anon, authenticated;
revoke all on function public._recetario_retiro_candado() from public, anon, authenticated;
revoke all on function public._recetario_lote_candado() from public, anon, authenticated;
create trigger trg_inv_receta_propuestas_candado before update or delete on public.inv_receta_propuestas
  for each row execute function public._recetario_propuesta_candado();
create trigger trg_inv_receta_retiros_candado before update or delete on public.inv_receta_retiros
  for each row execute function public._recetario_retiro_candado();
create trigger trg_inv_receta_lotes_candado before update or delete on public.inv_receta_lotes
  for each row execute function public._recetario_lote_candado();
create trigger trg_inv_receta_propuestas_sin_truncate before truncate on public.inv_receta_propuestas
  for each statement execute function public._recetario_sin_truncate();
create trigger trg_inv_receta_retiros_sin_truncate before truncate on public.inv_receta_retiros
  for each statement execute function public._recetario_sin_truncate();
create trigger trg_inv_receta_lotes_sin_truncate before truncate on public.inv_receta_lotes
  for each statement execute function public._recetario_sin_truncate();

do $rls292$
declare t text;
begin
  foreach t in array array['inv_receta_lotes', 'inv_receta_retiros', 'inv_receta_propuestas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $rls292$;
comment on table public.inv_receta_propuestas is
  'Mig 292. Revisión de un jefe (tablet o sesión) sobre una ficha: propuesta que gerencia publica o devuelve. Sin plata. Escribe solo recetario_jefe_* y recetario_propuesta*.';
comment on table public.inv_receta_retiros is
  'Mig 292. «Esta versión publicada no vale» (deshacer · corrige un error → corregida_por). Solo inserta; se anula, no se borra. Lo lee _recetario_vigente.';
comment on table public.inv_receta_lotes is
  'Mig 292. Un lote que se puede deshacer (publicar; venta e ingredientes en el PR 6), con qué hizo cada fila.';

-- ── 2. D-RC-2: el contador escribe y publica como el owner (una línea de permiso en tres funciones de la 246) ───────
create or replace function public._recetario_puede_escribir(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(case public.get_my_role()::text
    when 'owner' then p_local is null or exists (select 1 from public.locations l where l.id = p_local)
    when 'contador' then p_local is null or exists (select 1 from public.locations l where l.id = p_local)
    when 'manager' then p_local is not null and p_local = any (public._recetario_mis_locales())
    else false
  end, false)
$$;

create or replace function public.recetario_insumo_guardar(p_id uuid, p_nombre text, p_unidad_base text,
                                                           p_alergenos text[] default '{}', p_activo boolean default true)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), ''); v_id uuid;
begin
  if v_rol not in ('owner', 'manager', 'contador') or (p_id is not null and v_rol <> 'owner') then
    raise exception 'Crean insumos owner, contador y manager; los cambia solo el owner' using errcode = '42501';
  end if;
  if not public._recetario_alergenos_ok(coalesce(p_alergenos, '{}')) then
    raise exception 'Alérgeno fuera de la lista' using errcode = '22023';
  end if;
  if p_id is null then
    select id into v_id from public.inv_receta_insumos where lower(btrim(nombre)) = lower(btrim(p_nombre));
    if v_id is not null then return v_id; end if;   -- ya existe con ese nombre: no se duplica
    insert into public.inv_receta_insumos (nombre, unidad_base, alergenos, activo, creado_por)
    values (btrim(p_nombre), p_unidad_base, coalesce(p_alergenos, '{}'), coalesce(p_activo, true), auth.uid())
    returning id into v_id;
  else
    update public.inv_receta_insumos set nombre = btrim(p_nombre), unidad_base = p_unidad_base,
           alergenos = coalesce(p_alergenos, '{}'), activo = coalesce(p_activo, activo)
     where id = p_id returning id into v_id;
    if v_id is null then raise exception 'No existe ese insumo' using errcode = '22023'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.recetario_receta_guardar(p_id uuid, p_nombre text, p_area text, p_tipo text,
                                                           p_categoria_id uuid default null, p_activa boolean default true,
                                                           p_id_origen text default null)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), ''); v_id uuid; v_viejo public.inv_recetas;
begin
  if v_rol not in ('owner', 'manager', 'contador') or (p_id is not null and v_rol <> 'owner') then
    raise exception 'Crean recetas owner, contador y manager; las cambia solo el owner' using errcode = '42501';
  end if;
  if p_categoria_id is not null
     and not exists (select 1 from public.inv_receta_categorias c where c.id = p_categoria_id and c.area = p_area) then
    raise exception 'La categoría no es de esa área' using errcode = '22023';
  end if;
  if p_id is null then
    insert into public.inv_recetas (nombre, area, tipo, categoria_id, activa, id_origen, creado_por)
    values (btrim(p_nombre), p_area, p_tipo, p_categoria_id, coalesce(p_activa, true), p_id_origen, auth.uid())
    returning id into v_id;
  else
    select * into v_viejo from public.inv_recetas where id = p_id for update;
    if not found then raise exception 'No existe esa receta' using errcode = '22023'; end if;
    if v_viejo.tipo = 'preparacion' and p_tipo <> 'preparacion'
       and exists (select 1 from public.inv_receta_lineas l where l.subreceta_id = p_id) then
      raise exception 'Esta preparación se usa como sub-receta: no cambia de tipo' using errcode = '22023';
    end if;
    update public.inv_recetas set nombre = btrim(p_nombre), area = p_area, tipo = p_tipo, categoria_id = p_categoria_id,
           activa = coalesce(p_activa, activa), id_origen = coalesce(p_id_origen, id_origen), actualizado_en = now()
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- ── 3. Qué versión vale un día (§3.3 punto 1; la única definición) ────────────────────────────────────────────────
-- Candidatas: publicadas sin retiro «deshacer». Orden: variante del local con «vigente desde» ≤ día · base con «vigente
-- desde» ≤ día · la PRIMERA de la base (D-RC-4: vale hacia atrás) · la primera de la variante. Si la elegida se retiró
-- por «corrige un error», vale la que la corrigió (y así, si esa también se corrigió): corregir la versión 2 no hace
-- volver la 1 en ese período. Día = día de calendario de Costa Rica.
create function public._recetario_vigente(p_receta uuid, p_local text, p_dia date)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  with recursive c as (
    select v.id, v.location_id, v.numero, v.vigente_desde,
           (v.vigente_desde at time zone 'America/Costa_Rica')::date <= p_dia as ya
      from public.inv_receta_versiones v
     where v.receta_id = p_receta and v.estado = 'publicada'
       and (v.location_id is null or v.location_id = p_local)
       and not exists (select 1 from public.inv_receta_retiros t
                        where t.version_id = v.id and t.anulado_en is null and t.motivo = 'deshacer')
  ), pick as (
    select c.id from c
     order by case when c.location_id is not null and c.ya then 1
                   when c.location_id is null and c.ya then 2
                   when c.location_id is null then 3 else 4 end,
              case when c.ya then c.vigente_desde end desc nulls last,
              case when c.ya then c.numero end desc nulls last,
              c.numero asc
     limit 1
  ), cadena (id, n) as (
    select id, 0 from pick
    union all
    select t.corregida_por, k.n + 1
      from cadena k join public.inv_receta_retiros t
        on t.version_id = k.id and t.motivo = 'corrige_error' and t.anulado_en is null
     where k.n < 20
       and not exists (select 1 from public.inv_receta_retiros d
                        where d.version_id = t.corregida_por and d.anulado_en is null and d.motivo = 'deshacer')
  )
  select id from cadena order by n desc limit 1
$$;

-- ¿La ficha tiene alguna versión publicada que vale (sin «deshacer»)? (base de la marca)
create function public._recetario_publicada_base(p_receta uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.inv_receta_versiones v
                  where v.receta_id = p_receta and v.location_id is null and v.estado = 'publicada'
                    and not exists (select 1 from public.inv_receta_retiros t
                                     where t.version_id = v.id and t.anulado_en is null and t.motivo = 'deshacer'))
$$;

create function public._recetario_hoy()
returns date language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'America/Costa_Rica')::date
$$;

-- Lo que el jefe revisa de una ficha en un local: la versión que vale hoy; si no hay, el borrador que dejó el importador;
-- si tampoco (se publicó y se deshizo), la última publicada de la base aunque esté retirada (trae sus pasos y cuidados).
create function public._recetario_fuente(p_receta uuid, p_local text)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(public._recetario_vigente(p_receta, p_local, public._recetario_hoy()),
                  (select i.version_id from public.inv_receta_importacion i join public.inv_receta_versiones v on v.id = i.version_id
                    where i.receta_id = p_receta and v.estado = 'borrador'),
                  (select v.id from public.inv_receta_versiones v
                    where v.receta_id = p_receta and v.location_id is null and v.estado = 'publicada'
                    order by v.numero desc limit 1))
$$;

-- Líneas de una versión, con nombres (lista blanca: sin plata).
create function public._recetario_lineas_json(p_version uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'orden', l.orden, 'insumo_id', l.insumo_id, 'insumo', i.nombre, 'unidad_base', i.unidad_base,
           'subreceta_id', l.subreceta_id, 'subreceta', s.nombre,
           'sub_publicada', case when l.subreceta_id is not null then public._recetario_publicada_base(l.subreceta_id) end,
           'cantidad', trim_scale(l.cantidad), 'unidad', l.unidad, 'nota', l.nota) order by l.orden), '[]'::jsonb)
    from public.inv_receta_lineas l
    left join public.inv_receta_insumos i on i.id = l.insumo_id
    left join public.inv_recetas s on s.id = l.subreceta_id
   where l.version_id = p_version
$$;

-- Líneas de un contenido propuesto, con nombres (lista blanca: sin plata).
create function public._recetario_contenido_json(p_contenido jsonb)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'lineas', coalesce((select jsonb_agg(jsonb_build_object(
                'orden', x.n - 1, 'insumo_id', i.id, 'insumo', coalesce(i.nombre, x.e->'insumo_nuevo'->>'nombre'),
                'unidad_base', coalesce(i.unidad_base, x.e->'insumo_nuevo'->>'unidad_base'),
                'insumo_nuevo', x.e ? 'insumo_nuevo',
                'subreceta_id', s.id, 'subreceta', s.nombre,
                'sub_publicada', case when s.id is not null then public._recetario_publicada_base(s.id) end,
                'cantidad', x.e->'cantidad', 'unidad', x.e->>'unidad', 'nota', x.e->>'nota') order by x.n)
              from jsonb_array_elements(coalesce(p_contenido->'lineas', '[]'::jsonb)) with ordinality x(e, n)
              left join public.inv_receta_insumos i on i.id = nullif(x.e->>'insumo_id', '')::uuid
              left join public.inv_recetas s on s.id = nullif(x.e->>'subreceta_id', '')::uuid), '[]'::jsonb),
    'rinde', p_contenido->'rinde', 'dudas', coalesce(p_contenido->'dudas', '[]'::jsonb), 'nota', p_contenido->'nota')
$$;

-- Normaliza y valida el contenido que manda el jefe (forma de la 246 + insumo nuevo + dudas). Lanza 22023 en claro.
-- { lineas: [{insumo_id | subreceta_id | insumo_nuevo: {nombre, unidad_base}, cantidad, unidad, nota?}],
--   rinde: {cantidad, unidad} | null, dudas: [{texto}], nota: texto }
create function public._recetario_contenido_normalizar(p_receta uuid, p_contenido jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c jsonb := coalesce(p_contenido, '{}'); x jsonb; v_out jsonb := '[]'; v_u text; v_base text; v_ins text; v_cant numeric;
  v_n int; v_rinde jsonb; v_dudas jsonb := '[]'; d jsonb; v_nom text;
begin
  if jsonb_typeof(c) <> 'object' then raise exception 'el contenido tiene que ser un objeto' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(c->'lineas', '[]')) <> 'array' or jsonb_array_length(coalesce(c->'lineas', '[]')) > 60 then
    raise exception 'las líneas van en una lista (60 como máximo)' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(coalesce(c->'lineas', '[]')) loop
    if jsonb_typeof(x) <> 'object' then raise exception 'línea ilegible' using errcode = '22023'; end if;
    v_n := num_nonnulls(nullif(x->>'insumo_id', ''), nullif(x->>'subreceta_id', ''), case when jsonb_typeof(x->'insumo_nuevo') = 'object' then 1 end);
    if v_n <> 1 then raise exception 'cada línea lleva un ingrediente, una preparación o un ingrediente nuevo (uno solo)' using errcode = '22023'; end if;
    if coalesce(x->>'insumo_id', x->>'subreceta_id', '') <> ''
       and coalesce(x->>'insumo_id', x->>'subreceta_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'línea con un ingrediente o una preparación ilegible' using errcode = '22023';
    end if;
    v_u := nullif(btrim(coalesce(x->>'unidad', '')), '');
    if v_u is null or not exists (select 1 from public._recetario_unidad(v_u)) then
      raise exception 'unidad desconocida en una línea' using errcode = '22023';
    end if;
    select u.base into v_base from public._recetario_unidad(v_u) u;
    if v_u = 'a_gusto' then v_cant := null;
    else
      v_cant := case when jsonb_typeof(x->'cantidad') = 'number' then (x->>'cantidad')::numeric end;
      if v_cant is null or v_cant <= 0 or v_cant > 100000 then
        raise exception 'escribí una cantidad mayor que cero' using errcode = '22023';
      end if;
    end if;
    if nullif(x->>'insumo_id', '') is not null then
      select i.unidad_base into v_ins from public.inv_receta_insumos i where i.id = (x->>'insumo_id')::uuid and i.activo;
      if v_ins is null then raise exception 'ese ingrediente no está en el glosario' using errcode = '22023'; end if;
      if v_base is not null and v_base <> v_ins then
        raise exception 'esa unidad no sirve para ese ingrediente (va en %)', case v_ins when 'g' then 'peso' when 'ml' then 'volumen' else 'unidades' end
          using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('insumo_id', (x->>'insumo_id')::uuid,
                 'cantidad', v_cant, 'unidad', v_u, 'nota', left(nullif(btrim(x->>'nota'), ''), 200))));
    elsif nullif(x->>'subreceta_id', '') is not null then
      if (x->>'subreceta_id')::uuid = p_receta
         or not exists (select 1 from public.inv_recetas r where r.id = (x->>'subreceta_id')::uuid and r.tipo = 'preparacion') then
        raise exception 'una preparación de la línea tiene que ser otra preparación que existe' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('subreceta_id', (x->>'subreceta_id')::uuid,
                 'cantidad', v_cant, 'unidad', v_u, 'nota', left(nullif(btrim(x->>'nota'), ''), 200))));
    else
      v_nom := btrim(coalesce(x->'insumo_nuevo'->>'nombre', ''));
      v_ins := x->'insumo_nuevo'->>'unidad_base';
      if length(v_nom) not between 1 and 120 or v_ins is null or v_ins not in ('g', 'ml', 'ud') then
        raise exception 'un ingrediente nuevo lleva nombre y medida (peso, volumen o unidades)' using errcode = '22023';
      end if;
      if v_base is not null and v_base <> v_ins then
        raise exception 'esa unidad no sirve para ese ingrediente nuevo' using errcode = '22023';
      end if;
      v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
                 'insumo_nuevo', jsonb_build_object('nombre', v_nom, 'unidad_base', v_ins),
                 'cantidad', v_cant, 'unidad', v_u, 'nota', left(nullif(btrim(x->>'nota'), ''), 200))));
    end if;
  end loop;
  if jsonb_typeof(c->'rinde') = 'object' then
    v_u := nullif(c->'rinde'->>'unidad', '');
    v_cant := case when jsonb_typeof(c->'rinde'->'cantidad') = 'number' then (c->'rinde'->>'cantidad')::numeric end;
    if v_u is null or (select u.base from public._recetario_unidad(v_u) u) is null or v_cant is null or v_cant <= 0 or v_cant > 1000000 then
      raise exception 'el rinde va con un número mayor que cero y una unidad que se pueda medir' using errcode = '22023';
    end if;
    v_rinde := jsonb_build_object('cantidad', v_cant, 'unidad', v_u);
  elsif c ? 'rinde' and jsonb_typeof(c->'rinde') <> 'null' then
    raise exception 'rinde ilegible' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(c->'dudas', '[]')) <> 'array' or jsonb_array_length(coalesce(c->'dudas', '[]')) > 20 then
    raise exception 'las dudas van en una lista (20 como máximo)' using errcode = '22023';
  end if;
  for d in select value from jsonb_array_elements(coalesce(c->'dudas', '[]')) loop
    v_nom := left(btrim(coalesce(d->>'texto', '')), 200);
    if v_nom <> '' then v_dudas := v_dudas || jsonb_build_array(jsonb_build_object('texto', v_nom)); end if;
  end loop;
  return jsonb_strip_nulls(jsonb_build_object('lineas', v_out, 'rinde', v_rinde, 'dudas', v_dudas,
                                              'nota', left(nullif(btrim(c->>'nota'), ''), 500)));
end $$;

-- Quién es el jefe que actúa: por aparato (credencial de la 244, local y área del aparato) o por sesión (empleado con
-- usuario). En los dos, jefe VIGENTE del área en ese local (inv_jefes_area). Sin jefe válido, 42501.
create function public._recetario_jefe(p_credencial text, p_area text, p_empleado uuid, p_local text)
returns table (location_id text, aparato_id uuid, perfil_id uuid, empleado_id uuid)
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos; v_local text; v_emp uuid;
begin
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;
  if p_credencial is not null then
    d := public._inv_aparato(p_credencial);
    if not (p_area = any (d.areas)) then
      raise exception 'este aparato no está habilitado para el área %', p_area using errcode = '42501';
    end if;
    if p_local is not null and p_local <> d.location_id then
      raise exception 'este aparato es de otro local' using errcode = '42501';
    end if;
    v_local := d.location_id; v_emp := p_empleado;
  else
    if auth.uid() is null or p_local is null then
      raise exception 'Solo el jefe del área revisa las recetas' using errcode = '42501';
    end if;
    select e.id into v_emp from public.employees e
     where e.profile_id = auth.uid() and e.is_active and (p_empleado is null or e.id = p_empleado)
       and exists (select 1 from public.inv_jefes_area j where j.employee_id = e.id and j.vigente
                     and j.location_id = p_local and j.area = p_area)
     order by e.id limit 1;
    v_local := p_local;
  end if;
  if v_emp is null or not exists (
       select 1 from public.inv_jefes_area j join public.employees e on e.id = j.employee_id
        where j.vigente and j.location_id = v_local and j.area = p_area and j.employee_id = v_emp and e.is_active) then
    raise exception 'Solo el jefe de % revisa las recetas', case p_area when 'barra' then 'Barra' else 'Cocina' end
      using errcode = '42501';
  end if;
  return query select v_local, d.id, case when p_credencial is null then auth.uid() end, v_emp;
end $$;

-- ── 4. El jefe: sus fichas (lista blanca, sin plata) ───────────────────────────────────────────────────────────────
-- Sin jefe elegido (o no vigente) por aparato: solo la lista de jefes del área para elegir (las recetas son secreto).
create function public.recetario_jefe_fichas(p_credencial text, p_area text, p_empleado uuid default null, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; d public.inv_dispositivos; v_local text; v_jefes jsonb;
begin
  if p_credencial is not null then
    d := public._inv_aparato(p_credencial);
    if p_area is null or not (p_area = any (d.areas)) then
      raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
    end if;
    v_local := d.location_id;
  else
    v_local := p_local;
  end if;
  v_jefes := coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre) order by e.nombre, e.id)
                         from public._inv_conteo_empleados(v_local) e
                        where exists (select 1 from public.inv_jefes_area x join public.employees y on y.id = x.employee_id
                                       where x.vigente and x.location_id = v_local and x.area = p_area
                                         and x.employee_id = e.id and y.is_active)), '[]'::jsonb);
  if p_credencial is not null and (p_empleado is null or not exists (
       select 1 from public.inv_jefes_area x join public.employees y on y.id = x.employee_id
        where x.vigente and x.location_id = v_local and x.area = p_area and x.employee_id = p_empleado and y.is_active)) then
    return jsonb_build_object('local', v_local, 'area', p_area, 'jefes', v_jefes, 'fichas', null);
  end if;
  select * into j from public._recetario_jefe(p_credencial, p_area, p_empleado, p_local);
  return (
    with pr as materialized (select * from public._recetario_prioridad(j.location_id)),
    r as materialized (
      select r.id, r.nombre, r.tipo, r.area, coalesce(pr.venta_pct, 0) as pct,
             public._recetario_fuente(r.id, j.location_id) as fuente,
             public._recetario_vigente(r.id, j.location_id, public._recetario_hoy()) as vigente
        from public.inv_recetas r left join pr on pr.receta_id = r.id
       where r.activa and public._recetario_area_jefe(r.area) = p_area
    ),
    f as (
      select r.*, v.estado as fuente_estado, v.rinde_cantidad, v.rinde_unidad, v.pasos, v.pcc, v.alergenos,
             i.dudas, i.fuente as imp_fuente,
             p.id as prop_id, p.estado as prop_estado, p.accion as prop_accion, p.contenido as prop_contenido,
             p.motivo_devolucion, p.actualizado_en as prop_en, p.empleado_id as prop_emp,
             (select count(*) from public.inv_receta_versiones w where w.receta_id = r.id) as n_versiones
        from r
        left join public.inv_receta_versiones v on v.id = r.fuente
        left join public.inv_receta_importacion i on i.receta_id = r.id
        left join public.inv_receta_propuestas p on p.receta_id = r.id and p.location_id = j.location_id
                                                and p.estado in ('abierta', 'enviada', 'devuelta')
    )
    select jsonb_build_object(
      'local', j.location_id, 'area', p_area, 'jefes', v_jefes,
      'resumen', jsonb_build_object(
         'fichas', (select count(*) from f),
         'publicadas', (select count(*) from f where vigente is not null and prop_id is null),
         'enviadas', (select count(*) from f where prop_estado = 'enviada'),
         'falta_pct', (select round(least(1, coalesce(sum(pct) filter (where vigente is null and coalesce(prop_estado, '') <> 'enviada'), 0)) * 100, 1) from f)),
      'fichas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', f.id, 'nombre', f.nombre, 'tipo', f.tipo, 'area', f.area, 'venta_pct', round(f.pct * 100, 1),
          'estado', case when f.prop_estado is not null then f.prop_estado
                         when f.vigente is not null then 'publicada'
                         when f.n_versiones = 0 then 'sin_escribir' else 'por_revisar' end,
          'fuente_version', f.fuente, 'fuente_publicada', f.fuente_estado = 'publicada',
          'lineas', case when f.fuente is not null then public._recetario_lineas_json(f.fuente) else '[]'::jsonb end,
          'rinde', case when f.rinde_cantidad is not null then jsonb_build_object('cantidad', trim_scale(f.rinde_cantidad), 'unidad', f.rinde_unidad) end,
          'pasos', coalesce((select jsonb_agg(e->>'texto') from jsonb_array_elements(f.pasos) e), '[]'::jsonb),
          'cuidado', coalesce((select jsonb_agg(e->>'texto') from jsonb_array_elements(f.pcc) e), '[]'::jsonb),
          'alergenos', case when f.alergenos is null then null else to_jsonb(f.alergenos) end,
          'huecos', case when coalesce(f.fuente_estado, 'borrador') = 'borrador' then coalesce((select jsonb_agg(jsonb_build_object(
                       'tipo', e->>'tipo', 'linea', e->'linea', 'detalle', left(e->>'detalle', 200))) from jsonb_array_elements(f.dudas) e), '[]'::jsonb)
                     else '[]'::jsonb end,
          'afuera', case when coalesce(f.fuente_estado, 'borrador') = 'borrador' then coalesce((select jsonb_agg(jsonb_build_object(
                       'orden', e->'orden', 'texto', left(e->>'texto', 200), 'insumo', left(e->>'insumo', 120), 'sub', e->>'sub',
                       'cantidad', case when jsonb_typeof(e->'cantidad') = 'number' then e->'cantidad' end, 'unidad', left(e->>'unidad', 20)))
                       from jsonb_array_elements(case when jsonb_typeof(f.imp_fuente->'lineas') = 'array' then f.imp_fuente->'lineas' else '[]'::jsonb end) e
                      where not coalesce((e->>'valida')::boolean, false)), '[]'::jsonb)
                     else '[]'::jsonb end,
          'respuestas', coalesce((select jsonb_agg(jsonb_build_object(
                          'clave', q.clave, 'tipo', a.tipo, 'cantidad', trim_scale(a.cantidad), 'unidad', a.unidad,
                          'insumo_id', a.insumo_id, 'insumo', (select n.nombre from public.inv_receta_insumos n where n.id = a.insumo_id),
                          'opcion', a.opcion) order by q.clave)
                          from public.inv_receta_preguntas q join public.inv_receta_respuestas a on a.id = q.respuesta_id
                         where q.receta_id = f.id and q.estado = 'respondida' and a.location_id = j.location_id), '[]'::jsonb),
          'revision', case when f.prop_id is null then null else jsonb_build_object(
                         'id', f.prop_id, 'estado', f.prop_estado, 'accion', f.prop_accion,
                         'contenido', public._recetario_contenido_json(f.prop_contenido), 'motivo', f.motivo_devolucion,
                         'empezo', (select e.nombre from public._inv_conteo_empleados(j.location_id) e where e.id = f.prop_emp),
                         'en', f.prop_en) end)
          order by (f.prop_estado = 'devuelta') desc nulls last, f.pct desc, f.nombre, f.id) from f), '[]'::jsonb),
      -- §3.6: solo lo de su área. Ingredientes = los que lleva alguna ficha de su área; preparaciones = las de su área y
      -- las de otra área que una ficha suya usa como sub-receta.
      'insumos', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'nombre', i.nombre, 'unidad_base', i.unidad_base)
                                            order by lower(i.nombre), i.id) from public.inv_receta_insumos i
                            where i.activo
                              and exists (select 1 from public.inv_receta_lineas l
                                            join public.inv_receta_versiones w on w.id = l.version_id
                                            join public.inv_recetas x on x.id = w.receta_id
                                           where l.insumo_id = i.id and public._recetario_area_jefe(x.area) = p_area)), '[]'::jsonb),
      'preparaciones', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'area', p.area,
                                                                     'publicada', public._recetario_publicada_base(p.id))
                                                  order by lower(p.nombre), p.id)
                                   from public.inv_recetas p
                                  where p.tipo = 'preparacion' and p.activa
                                    and (public._recetario_area_jefe(p.area) = p_area
                                         or exists (select 1 from public.inv_receta_lineas l
                                                      join public.inv_receta_versiones w on w.id = l.version_id
                                                      join public.inv_recetas x on x.id = w.receta_id
                                                     where l.subreceta_id = p.id and public._recetario_area_jefe(x.area) = p_area))), '[]'::jsonb))
  );
end $$;

-- ── 5. El jefe guarda y envía su revisión ──────────────────────────────────────────────────────────────────────────
-- Idempotente por id (lo pone el aparato). Una sola abierta por ficha y local: si ya hay otra, no se crea y se devuelve
-- cuál es y quién la empezó (la tablet sigue esa). Guardar una enviada o devuelta la vuelve a «abierta» (hay que enviar
-- de nuevo). Una publicada o descartada no cambia: «ya_publicada» / «descartada», sin error crudo.
create function public.recetario_jefe_guardar(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_receta uuid,
                                              p_accion text, p_contenido jsonb, p_sobre_version uuid default null,
                                              p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; v_rec public.inv_recetas; v_prev public.inv_receta_propuestas; v_otra public.inv_receta_propuestas;
        v_cont jsonb;
begin
  select * into j from public._recetario_jefe(p_credencial, p_area, p_empleado, p_local);
  if p_id is null then raise exception 'falta el id de la revisión' using errcode = '22023'; end if;
  select * into v_rec from public.inv_recetas where id = p_receta;
  if not found or public._recetario_area_jefe(v_rec.area) is distinct from p_area then
    raise exception 'esa ficha no es de tu área' using errcode = '42501';
  end if;
  if p_accion is null or p_accion not in ('asi_lo_hacemos', 'no_se_hace_mas', 'se_compra_hecha', 'pasar_al_dueno') then
    raise exception 'acción desconocida' using errcode = '22023';
  end if;
  if p_accion = 'se_compra_hecha' and v_rec.tipo <> 'preparacion' then
    raise exception '«se compra hecha» es solo para una preparación' using errcode = '22023';
  end if;
  if p_sobre_version is not null and not exists (select 1 from public.inv_receta_versiones v
                                                  where v.id = p_sobre_version and v.receta_id = p_receta) then
    raise exception 'esa versión no es de esta ficha' using errcode = '22023';
  end if;
  v_cont := case when p_accion in ('no_se_hace_mas', 'pasar_al_dueno') and (p_contenido is null or p_contenido = '{}'::jsonb)
                 then '{"lineas":[],"dudas":[]}'::jsonb else public._recetario_contenido_normalizar(p_receta, p_contenido) end;

  select * into v_prev from public.inv_receta_propuestas where id = p_id for update;
  if found then
    if v_prev.receta_id <> p_receta or v_prev.location_id <> j.location_id or v_prev.area <> p_area then
      raise exception 'id de la revisión repetido' using errcode = '22023';
    end if;
    if v_prev.estado = 'publicada' then
      return jsonb_build_object('ok', false, 'motivo', 'ya_publicada', 'id', v_prev.id);
    end if;
    if v_prev.estado = 'descartada' then
      return jsonb_build_object('ok', false, 'motivo', 'descartada', 'id', v_prev.id);
    end if;
    update public.inv_receta_propuestas set
      contenido = v_cont, accion = p_accion, estado = 'abierta',
      sobre_version = coalesce(p_sobre_version, sobre_version),
      sobre_huella = case when p_sobre_version is not null then public._recetario_huella(p_sobre_version) else sobre_huella end,
      ultimo_empleado_id = j.empleado_id, aparato_id = coalesce(j.aparato_id, aparato_id), perfil_id = coalesce(j.perfil_id, perfil_id),
      revisores = case when j.empleado_id = any (revisores) then revisores else revisores || j.empleado_id end,
      revisores_perfil = case when j.perfil_id is null or j.perfil_id = any (revisores_perfil) then revisores_perfil else revisores_perfil || j.perfil_id end,
      actualizado_en = now()
     where id = p_id;
    return jsonb_build_object('ok', true, 'id', p_id, 'estado', 'abierta', 'nueva', false);
  end if;

  select * into v_otra from public.inv_receta_propuestas
   where receta_id = p_receta and location_id = j.location_id and estado in ('abierta', 'enviada', 'devuelta');
  if found then
    return jsonb_build_object('ok', false, 'motivo', 'otra_abierta', 'id', v_otra.id,
      'empezo', (select e.nombre from public._inv_conteo_empleados(j.location_id) e where e.id = v_otra.empleado_id));
  end if;
  begin
    insert into public.inv_receta_propuestas (id, receta_id, location_id, area, sobre_version, sobre_huella, contenido, accion,
                                              empleado_id, aparato_id, perfil_id, ultimo_empleado_id, revisores, revisores_perfil)
    values (p_id, p_receta, j.location_id, p_area, p_sobre_version,
            case when p_sobre_version is not null then public._recetario_huella(p_sobre_version) end, v_cont, p_accion,
            j.empleado_id, j.aparato_id, j.perfil_id, j.empleado_id, array[j.empleado_id],
            case when j.perfil_id is null then '{}'::uuid[] else array[j.perfil_id] end);
  exception when unique_violation then
    select * into v_otra from public.inv_receta_propuestas
     where id = p_id or (receta_id = p_receta and location_id = j.location_id and estado in ('abierta', 'enviada', 'devuelta'))
     order by (id = p_id) desc limit 1;
    return jsonb_build_object('ok', false, 'motivo', case when v_otra.id = p_id then 'repetida' else 'otra_abierta' end, 'id', v_otra.id);
  end;
  return jsonb_build_object('ok', true, 'id', p_id, 'estado', 'abierta', 'nueva', true);
end $$;

-- Enviar: «así lo hacemos» pide al menos una línea; una preparación, su rinde; «se compra hecha», una línea de
-- ingrediente y su rinde. Las dudas («no sé») no frenan. Ya enviada: «repetida».
create function public.recetario_jefe_enviar(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; p public.inv_receta_propuestas; v_tipo text; v_n int;
begin
  select * into j from public._recetario_jefe(p_credencial, p_area, p_empleado, p_local);
  select * into p from public.inv_receta_propuestas where id = p_id for update;
  if not found or p.location_id <> j.location_id or p.area <> p_area then
    raise exception 'esa revisión no es de este local y área' using errcode = '22023';
  end if;
  if p.estado = 'enviada' then return jsonb_build_object('ok', true, 'id', p.id, 'estado', 'enviada', 'repetida', true); end if;
  if p.estado in ('publicada', 'descartada') then
    return jsonb_build_object('ok', false, 'motivo', case p.estado when 'publicada' then 'ya_publicada' else 'descartada' end, 'id', p.id);
  end if;
  select r.tipo into v_tipo from public.inv_recetas r where r.id = p.receta_id;
  v_n := jsonb_array_length(coalesce(p.contenido->'lineas', '[]'));
  if p.accion = 'asi_lo_hacemos' and v_n = 0 then
    raise exception 'la ficha no tiene ingredientes: agregalos o elegí «No lo hacemos más»' using errcode = '22023';
  end if;
  if p.accion in ('asi_lo_hacemos', 'se_compra_hecha') and v_tipo = 'preparacion' and jsonb_typeof(p.contenido->'rinde') is distinct from 'object' then
    raise exception 'falta cuánto sale de esta receta (rinde)' using errcode = '22023';
  end if;
  if p.accion = 'se_compra_hecha' and (v_n <> 1 or (p.contenido->'lineas'->0) ? 'subreceta_id') then
    raise exception '«se compra hecha» lleva un solo ingrediente (el producto comprado)' using errcode = '22023';
  end if;
  update public.inv_receta_propuestas set estado = 'enviada', enviado_en = now(), actualizado_en = now(),
         ultimo_empleado_id = j.empleado_id,
         revisores = case when j.empleado_id = any (revisores) then revisores else revisores || j.empleado_id end,
         revisores_perfil = case when j.perfil_id is null or j.perfil_id = any (revisores_perfil) then revisores_perfil else revisores_perfil || j.perfil_id end
   where id = p.id;
  return jsonb_build_object('ok', true, 'id', p.id, 'estado', 'enviada', 'repetida', false);
end $$;

-- ── 6. Gerencia: lo que hay para publicar («antes y ahora» y avisos; sin plata) ────────────────────────────────────
create function public.recetario_propuestas(p_local text, p_estado text default 'enviada')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), '');
begin
  if v_rol not in ('owner', 'contador', 'manager') or p_local is null or not (p_local = any (public._recetario_mis_locales())) then
    raise exception 'Solo gerencia de ese local ve las recetas para publicar' using errcode = '42501';
  end if;
  if p_estado is null or p_estado not in ('abierta', 'enviada', 'publicada', 'devuelta', 'descartada', 'todas') then
    raise exception 'estado desconocido' using errcode = '22023';
  end if;
  return (
    with pr as materialized (select * from public._recetario_prioridad(p_local)),
    p as (
      select p.*, r.nombre, r.area as receta_area, r.tipo, coalesce(pr.venta_pct, 0) as pct,
             public._recetario_publicada_base(p.receta_id) as tiene_publicada,
             i.actualizado_en as imp_en, i.resultado as imp_resultado
        from public.inv_receta_propuestas p join public.inv_recetas r on r.id = p.receta_id
        left join pr on pr.receta_id = p.receta_id
        left join public.inv_receta_importacion i on i.receta_id = p.receta_id
       where p.location_id = p_local and (p_estado = 'todas' or p.estado = p_estado)
    ),
    q as (
      select p.*, public._recetario_lineas_json(p.sobre_version) as antes, public._recetario_contenido_json(p.contenido) as ahora,
             (select jsonb_build_object('cantidad', trim_scale(v.rinde_cantidad), 'unidad', v.rinde_unidad)
                from public.inv_receta_versiones v where v.id = p.sobre_version and v.rinde_cantidad is not null) as rinde_antes
        from p
    )
    select jsonb_build_object(
      'local', p_local, 'puede_publicar', v_rol in ('owner', 'contador'),
      'propuestas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', q.id, 'receta', jsonb_build_object('id', q.receta_id, 'nombre', q.nombre, 'area', q.receta_area, 'tipo', q.tipo),
          'venta_pct', round(q.pct * 100, 1), 'estado', q.estado, 'accion', q.accion,
          'quien', (select e.nombre from public._inv_conteo_empleados(p_local) e where e.id = coalesce(q.ultimo_empleado_id, q.empleado_id)),
          'aparato', (select d.nombre from public.inv_dispositivos d where d.id = q.aparato_id),
          'enviado_en', q.enviado_en, 'actualizado_en', q.actualizado_en, 'motivo_devolucion', q.motivo_devolucion,
          'requiere_tipo_cambio', q.tiene_publicada,
          'antes', q.antes, 'rinde_antes', q.rinde_antes, 'ahora', q.ahora,
          'avisos', (
            select coalesce(jsonb_agg(a.x), '[]'::jsonb) from (
              select jsonb_build_object('tipo', 'sub_sin_publicar', 'detalle', l->>'subreceta') as x
                from jsonb_array_elements(q.ahora->'lineas') l where l->>'subreceta_id' is not null and not (l->>'sub_publicada')::boolean
              union all
              select jsonb_build_object('tipo', 'cambio_grande', 'detalle', coalesce(n->>'insumo', n->>'subreceta'),
                                        'antes', jsonb_build_object('cantidad', o->'cantidad', 'unidad', o->>'unidad'),
                                        'ahora', jsonb_build_object('cantidad', n->'cantidad', 'unidad', n->>'unidad'))
                from jsonb_array_elements(q.ahora->'lineas') n
                join jsonb_array_elements(q.antes) o
                  on coalesce(o->>'insumo_id', o->>'subreceta_id') = coalesce(n->>'insumo_id', n->>'subreceta_id')
                cross join lateral (select (select u.mult from public._recetario_unidad(o->>'unidad') u) mo,
                                           (select u.mult from public._recetario_unidad(n->>'unidad') u) mn,
                                           (select u.base from public._recetario_unidad(o->>'unidad') u) bo,
                                           (select u.base from public._recetario_unidad(n->>'unidad') u) bn) k
               where jsonb_typeof(o->'cantidad') = 'number' and jsonb_typeof(n->'cantidad') = 'number'
                 and k.mo is not null and k.mn is not null and k.bo = k.bn
                 and ((n->>'cantidad')::numeric * k.mn > 3 * (o->>'cantidad')::numeric * k.mo
                      or (n->>'cantidad')::numeric * k.mn * 3 < (o->>'cantidad')::numeric * k.mo)
              union all
              select jsonb_build_object('tipo', 'dudas', 'detalle', jsonb_array_length(q.ahora->'dudas'))
               where jsonb_array_length(q.ahora->'dudas') > 0
              union all
              select jsonb_build_object('tipo', 'insumo_nuevo', 'detalle', l->>'insumo', 'unidad_base', l->>'unidad_base')
                from jsonb_array_elements(q.ahora->'lineas') l where (l->>'insumo_nuevo')::boolean
              union all
              select jsonb_build_object('tipo', q.accion) where q.accion in ('no_se_hace_mas', 'pasar_al_dueno', 'se_compra_hecha')
              union all
              select jsonb_build_object('tipo', 'cambio_en_drive')
               where q.imp_en is not null and q.imp_en > q.creado_en and coalesce(q.imp_resultado, '') not like 'conflicto%'
            ) a))
          order by q.pct desc, q.nombre, q.id) from q), '[]'::jsonb),
      'lotes', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'hecho_en', l.hecho_en,
                                                             'yo', l.hecho_por = auth.uid(),
                                                             'publicadas', (l.resultado->>'publicadas')::int)
                                          order by l.hecho_en desc)
                           from public.inv_receta_lotes l
                          where l.location_id = p_local and l.tipo = 'publicar' and l.deshecho_en is null
                            and l.hecho_en > now() - interval '30 days'), '[]'::jsonb))
  );
end $$;

-- ── 7. Gerencia: publicar en lote ──────────────────────────────────────────────────────────────────────────────────
-- p_lote: id del cliente (un reintento devuelve lo mismo). p_tipo_cambio: 'corrige_error' | 'cambia_desde', obligatorio
-- solo para una ficha que ya tiene una versión publicada que vale; p_desde: desde qué día (hoy o futuro) en
-- «cambia_desde». Devuelve por propuesta: publicada · sin_cambios · ya_publicada · error y otros motivos (no publica).
create function public.recetario_propuestas_publicar(p_lote uuid, p_local text, p_ids uuid[], p_tipo_cambio text default null,
                                                     p_desde date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_rol text := coalesce(public._recetario_rol(), ''); v_lote public.inv_receta_lotes;
  v_id uuid; p public.inv_receta_propuestas; v_filas jsonb := '[]'; v_fila jsonb; v_rec public.inv_recetas;
  v_mis_emp uuid[]; v_desde timestamptz; v_ver uuid; v_res jsonb; v_mala uuid; v_retiro uuid; v_anulado uuid;
  v_fuente public.inv_receta_versiones; v_cab jsonb; v_lin jsonb; x jsonb; v_ins uuid; v_base text; v_imp uuid; v_imp_h text;
  v_mio uuid; v_tipo text; v_borr_desc boolean;
begin
  if v_uid is null or v_rol not in ('owner', 'contador') then
    raise exception 'Publican el dueño y el contador' using errcode = '42501';
  end if;
  if p_local is null or not (p_local = any (public._recetario_mis_locales())) then
    raise exception 'local desconocido' using errcode = '42501';
  end if;
  if p_lote is null or p_ids is null or cardinality(p_ids) = 0 or cardinality(p_ids) > 200 then
    raise exception 'falta el lote o las fichas (200 como máximo)' using errcode = '22023';
  end if;
  if p_tipo_cambio is not null and p_tipo_cambio not in ('corrige_error', 'cambia_desde') then
    raise exception 'tipo de cambio desconocido' using errcode = '22023';
  end if;
  if p_desde is not null and p_desde < public._recetario_hoy() then
    raise exception 'un cambio rige desde hoy o desde un día que viene' using errcode = '22023';
  end if;
  select * into v_lote from public.inv_receta_lotes where id = p_lote;
  if found then
    if v_lote.hecho_por <> v_uid or v_lote.tipo <> 'publicar' or v_lote.location_id <> p_local then
      raise exception 'id del lote repetido' using errcode = '22023';
    end if;
    return coalesce(v_lote.resultado, '{}'::jsonb) || jsonb_build_object('repetido', true);
  end if;
  insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (p_lote, p_local, 'publicar', v_uid);
  select coalesce(array_agg(e.id), '{}') into v_mis_emp from public.employees e where e.profile_id = v_uid;
  v_desde := case when p_tipo_cambio = 'cambia_desde' and p_desde > public._recetario_hoy()
                  then (p_desde::timestamp at time zone 'America/Costa_Rica') end;

  foreach v_id in array (select array_agg(distinct u) from unnest(p_ids) u) loop
    v_fila := jsonb_build_object('propuesta', v_id);
    select * into p from public.inv_receta_propuestas where id = v_id for update;
    if not found or p.location_id <> p_local then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"no_existe"}'); continue;
    end if;
    v_fila := v_fila || jsonb_build_object('receta', p.receta_id);
    if p.estado = 'publicada' then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'ya_publicada', 'version', p.version_publicada)); continue;
    end if;
    if p.estado <> 'enviada' then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'no_enviada', 'estado', p.estado)); continue;
    end if;
    -- RC-11: quien revisó no publica lo suyo
    if v_uid = p.perfil_id or v_uid = any (p.revisores_perfil) or p.revisores && v_mis_emp then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"la_reviso_quien_publica"}'); continue;
    end if;
    if p.accion not in ('asi_lo_hacemos', 'se_compra_hecha') then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'no_es_contenido', 'accion', p.accion)); continue;
    end if;
    v_tipo := case when public._recetario_publicada_base(p.receta_id) then p_tipo_cambio else 'primera' end;
    if v_tipo is null then
      v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"falta_tipo_de_cambio"}'); continue;
    end if;
    begin
      select * into v_rec from public.inv_recetas where id = p.receta_id for update;
      v_borr_desc := false; v_retiro := null; v_anulado := null; v_imp := null; v_imp_h := null; v_mio := null;
      -- cabecera: la de lo que el jefe revisó (pasos, cuidados, alérgenos…), leída ANTES de descartar nada
      select * into v_fuente from public.inv_receta_versiones where id = coalesce(p.sobre_version, public._recetario_fuente(p.receta_id, p_local));
      -- el borrador importado que nadie tocó se descarta (248: después, el importador ya no la toca)
      select i.version_id, i.version_huella into v_imp, v_imp_h
        from public.inv_receta_importacion i join public.inv_receta_versiones v on v.id = i.version_id
       where i.receta_id = p.receta_id and v.estado = 'borrador' and v.location_id is null;
      if v_imp is not null and public._recetario_huella(v_imp) is not distinct from v_imp_h then
        delete from public.inv_receta_versiones where id = v_imp;
        v_borr_desc := true;
      end if;
      select v.id into v_mio from public.inv_receta_versiones v
       where v.receta_id = p.receta_id and v.location_id is null and v.estado = 'borrador' and v.creado_por = v_uid;
      if v_mio is not null then
        raise exception using errcode = 'P0292', message = 'borrador_propio';
      end if;
      v_cab := jsonb_build_object(
        'metodo', v_fuente.metodo, 'prep_min', v_fuente.prep_min, 'coccion_min', v_fuente.coccion_min,
        'rinde_cantidad', coalesce(p.contenido->'rinde'->'cantidad', to_jsonb(v_fuente.rinde_cantidad)),
        'rinde_unidad', coalesce(p.contenido->'rinde'->>'unidad', v_fuente.rinde_unidad),
        'porcion_texto', v_fuente.porcion_texto, 'presentacion', v_fuente.presentacion, 'decoracion', v_fuente.decoracion,
        'notas', v_fuente.notas, 'pasos', coalesce(v_fuente.pasos, '[]'), 'pcc', coalesce(v_fuente.pcc, '[]'),
        'alergenos', case when v_fuente.alergenos is null then null else to_jsonb(v_fuente.alergenos) end,
        'foto_path', case when split_part(coalesce(v_fuente.foto_path, ''), '/', 1) = 'base' then v_fuente.foto_path end,
        'nota_cambio', left('Revisión del jefe (app)' || coalesce(': ' || (p.contenido->>'nota'), ''), 500));
      -- líneas: un ingrediente nuevo se crea en el glosario (por la 246); si ya existe ese nombre con otra medida, error
      v_lin := '[]';
      for x in select value from jsonb_array_elements(coalesce(p.contenido->'lineas', '[]')) loop
        if x ? 'insumo_nuevo' then
          select i.id, i.unidad_base into v_ins, v_base from public.inv_receta_insumos i
           where lower(btrim(i.nombre)) = lower(btrim(x->'insumo_nuevo'->>'nombre'));
          if v_ins is not null and v_base <> x->'insumo_nuevo'->>'unidad_base' then
            raise exception 'el ingrediente nuevo «%» ya existe con otra medida', x->'insumo_nuevo'->>'nombre' using errcode = '22023';
          end if;
          if v_ins is null then
            v_ins := public.recetario_insumo_guardar(null, x->'insumo_nuevo'->>'nombre', x->'insumo_nuevo'->>'unidad_base', '{}'::text[], true);
          end if;
          x := (x - 'insumo_nuevo') || jsonb_build_object('insumo_id', v_ins);
        end if;
        v_lin := v_lin || jsonb_build_array(x);
      end loop;
      -- «corrige un error»: la versión que vale hoy (después de sus correcciones) queda retirada por la nueva
      v_mala := case when v_tipo = 'corrige_error' then public._recetario_vigente(p.receta_id, null, public._recetario_hoy()) end;
      v_ver := public.recetario_version_guardar(p.receta_id, null, null, v_cab, v_lin);
      v_res := public.recetario_version_publicar(v_ver, case when v_tipo = 'cambia_desde' then v_desde end);
      v_ver := (v_res->>'version_id')::uuid;
      if v_res->>'resultado' = 'publicada' then
        if v_tipo = 'corrige_error' and v_mala is not null and v_mala <> v_ver then
          insert into public.inv_receta_retiros (version_id, motivo, corregida_por, lote_id, hecho_por)
          values (v_mala, 'corrige_error', v_ver, p_lote, v_uid) returning id into v_retiro;
        end if;
      else
        -- la 246 dice «sin cambios»: es igual a la última publicada; si esa estaba retirada con «deshacer», vuelve a valer
        update public.inv_receta_retiros set anulado_por = v_uid, anulado_en = now()
         where version_id = v_ver and anulado_en is null and motivo = 'deshacer'
        returning id into v_anulado;
      end if;
      update public.inv_receta_propuestas set estado = 'publicada', version_publicada = v_ver, lote_id = p_lote,
             resuelto_por = v_uid, resuelto_en = now(), actualizado_en = now()
       where id = p.id;
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_strip_nulls(jsonb_build_object(
                   'resultado', v_res->>'resultado', 'version', v_ver, 'numero', (v_res->>'numero')::int, 'tipo', v_tipo,
                   'retiro_creado', v_retiro, 'retiro_anulado', v_anulado, 'corrige', case when v_retiro is not null then v_mala end,
                   'borrador_importado_descartado', case when v_borr_desc then true end)));
    exception when others then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object(
                   'resultado', case when sqlstate = 'P0292' then sqlerrm else 'error' end,
                   'detalle', case when sqlstate = 'P0292' then null else left(sqlstate || ': ' || sqlerrm, 300) end));
    end;
  end loop;

  v_res := jsonb_build_object('lote', p_lote, 'filas', v_filas,
             'publicadas', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' in ('publicada', 'sin_cambios')),
             'repetido', false);
  update public.inv_receta_lotes set filas = v_filas, resultado = v_res where id = p_lote;
  return v_res;
end $$;

-- ── 8. Gerencia: devolver al jefe (o descartar) ────────────────────────────────────────────────────────────────────
create function public.recetario_propuesta_devolver(p_id uuid, p_motivo text, p_descartar boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare p public.inv_receta_propuestas; v_mot text := left(nullif(btrim(coalesce(p_motivo, '')), ''), 200);
begin
  if auth.uid() is null or coalesce(public._recetario_rol(), '') not in ('owner', 'contador') then
    raise exception 'Devuelven el dueño y el contador' using errcode = '42501';
  end if;
  select * into p from public.inv_receta_propuestas where id = p_id for update;
  if not found or not (p.location_id = any (public._recetario_mis_locales())) then
    raise exception 'No existe esa revisión' using errcode = '22023';
  end if;
  if v_mot is null then raise exception 'falta el motivo' using errcode = '22023'; end if;
  if p.estado = (case when coalesce(p_descartar, false) then 'descartada' else 'devuelta' end) then
    return jsonb_build_object('ok', true, 'id', p.id, 'estado', p.estado, 'repetida', true);
  end if;
  if p.estado not in ('enviada', 'abierta', 'devuelta') then
    raise exception 'Solo se devuelve una revisión que no está publicada' using errcode = '22023';
  end if;
  update public.inv_receta_propuestas set estado = case when coalesce(p_descartar, false) then 'descartada' else 'devuelta' end,
         motivo_devolucion = v_mot, resuelto_por = auth.uid(), resuelto_en = now(), actualizado_en = now()
   where id = p.id;
  return jsonb_build_object('ok', true, 'id', p.id, 'estado', case when coalesce(p_descartar, false) then 'descartada' else 'devuelta' end,
                            'repetida', false);
end $$;

-- ── 9. Deshacer un lote ────────────────────────────────────────────────────────────────────────────────────────────
-- Publicar: retira («deshacer») lo que el lote publicó, anula los retiros que creó, repone los que anuló y vuelve las
-- propuestas a «enviada». Lo que cambió después (otra versión publicada de esa ficha, la versión ya retirada, la
-- propuesta ya no es de este lote) no se toca y se cuenta. Quién: quien lo hizo; owner y contador, cualquiera de su
-- local. 30 días. Dos veces: «ya_deshecho».
create function public.inv_receta_lote_deshacer(p_lote uuid)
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

-- ── 10. Permisos ───────────────────────────────────────────────────────────────────────────────────────────────────
do $permisos292$
declare f text;
begin
  -- internas: nadie de afuera (las llaman las funciones de arriba, que corren como su dueño)
  foreach f in array array['public._recetario_vigente(uuid,text,date)', 'public._recetario_publicada_base(uuid)',
                           'public._recetario_hoy()', 'public._recetario_fuente(uuid,text)', 'public._recetario_lineas_json(uuid)',
                           'public._recetario_contenido_json(jsonb)', 'public._recetario_contenido_normalizar(uuid,jsonb)',
                           'public._recetario_jefe(text,text,uuid,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- las del jefe: aparato (anon con credencial, como la 269/270/280) o sesión. Sin credencial válida: 42501.
  foreach f in array array['public.recetario_jefe_fichas(text,text,uuid,text)',
                           'public.recetario_jefe_guardar(text,text,uuid,uuid,uuid,text,jsonb,uuid,text)',
                           'public.recetario_jefe_enviar(text,text,uuid,uuid,text)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated, service_role', f);
  end loop;
  -- gerencia: solo con sesión (adentro miran rol y local)
  foreach f in array array['public.recetario_propuestas(text,text)',
                           'public.recetario_propuestas_publicar(uuid,text,uuid[],text,date)',
                           'public.recetario_propuesta_devolver(uuid,text,boolean)',
                           'public.inv_receta_lote_deshacer(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  -- las tres de la 246 que se reemplazaron conservan sus grants (create or replace no los toca); se reafirman
  foreach f in array array['public._recetario_puede_escribir(text)', 'public.recetario_insumo_guardar(uuid,text,text,text[],boolean)',
                           'public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $permisos292$;

comment on function public._recetario_vigente(uuid, text, date) is
  'Mig 292. La única definición de qué versión de una ficha vale un día (variante del local, base, primera hacia atrás, retiros).';

commit;
