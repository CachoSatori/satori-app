-- ╔═══════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 298 · Recetario PR 6 — esquema de vínculos (lo que se vende → ficha; ingrediente → producto)        ║
-- ╚═══════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- Número final 298 (R16: nació con otro número; la 294 y la 295 entraron antes a prod).
--
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md §5 PR 6 (§2.3, §2.4, §2.5, §3.2–3.7, §4, §7, §10). Sin
-- pantalla: la usan el PR 7 (Salud y ligar lo que se vende) y el PR 8 (ligar ingredientes). Decisiones del dueño del
-- 20-dic que valen acá: D-RC-2 (a) (el contador crea fichas como el owner, ya aplicado por la 292) y D-RC-4 (a).
--
-- Lo que crea (RLS prendida, sin políticas ni grants: todo por funciones; NINGUNA columna de plata, RC-1):
--   · N3 inv_receta_pos: «este código del PoS, en este local, es esta ficha» (o «no gasta producto»), con porciones,
--     «vigente desde» (vacío = desde siempre; el primero vale desde siempre, §3.3 punto 2), el nombre del PoS al ligar,
--     de dónde salió la sugerencia y su similitud, y el lote. Se da de baja, no se borra.
--   · N4 inv_insumo_producto: «este ingrediente, en este local, es este producto» (o «no se compra»), con cuánto se
--     aprovecha (0 < r ≤ 1, D-RI-5; el arroz de sushi que «rinde» más de 100 % es una PREPARACIÓN con rinde, no un
--     aprovechamiento), la conversión entre medidas (unidades base del ingrediente por 1 unidad base del producto;
--     vacía = misma medida o «falta un dato»: NUNCA 1, RC-6), su origen, «vigente desde» y el lote. Varios vigentes
--     por ingrediente y local (el juego de productos vale junto). Guarda las medidas base con las que se ligó: si después
--     cambian las del ingrediente o del producto, el vínculo dice «falta un dato» hasta volver a ligarlo (la conversión
--     vieja no se aplica a la medida nueva).
--   · N8 inv_insumo_preguntas: la pregunta de gerencia al jefe («¿con qué lo hacen?», «¿cuánto pesa 1 litro?»,
--     «¿cuánto pesa 1 unidad?», «¿cuántos ml tiene 1 unidad?»). La respuesta no liga nada: vuelve como sugerencia.
--   · Lotes (N5, tabla de la 292): tipos «venta» e «ingredientes», con «Deshacer» (inv_receta_lote_deshacer de la 292
--     se reemplaza con guarda md5: la rama «publicar» queda igual, letra por letra).
--   · Lecturas: _inv_vinculo_factor (lo que da una unidad de stock: contenido × conversión × aprovechamiento, o null),
--     _inv_receta_pos_vigente y _inv_insumo_vinculos (qué vínculo vale un día), inv_recetas_salud (la métrica y sus
--     escalones, y los grupos de §2.3), inv_vinculos (lo ligado hoy y los últimos lotes), inv_insumo_preguntas.
--   · Escrituras: inv_receta_pos_lote, inv_insumo_producto_lote, inv_insumo_pregunta_crear / _anular (gerencia),
--     inv_insumo_preguntas_jefe / inv_insumo_pregunta_responder (jefe vigente del área).
--   · El gancho de la 229: _inv_freno_baja_articulo deja de ser null: frena pasar a otro o dar de baja un producto que
--     un ingrediente tiene ligado (caso 27). inv_producto_activo (229) se reemplaza con guarda md5 para consultarlo al
--     DESACTIVAR (hoy solo lo consultaban «pasar a otro» y el deshacer de compras en lote).
--
-- Decisiones propias (van al PR):
--   · Sin la función compartida de costo a fecha: Salud solo necesita saber SI un producto tiene costo (compra vigente o
--     costo manual), no cuánto. La función compartida queda para el PR 9, que la usa de verdad (y la 291 sigue igual).
--   · Salud no devuelve colones: porcentajes de la venta y conteos. «Cuánto se aprovecha sin revisar» se ordena por la
--     parte de la venta que lo usa (no por colones: eso es del PR 9). E4 y «platos que subieron» van null con su motivo.
--   · Las líneas «a gusto», «pizca» y «dash» no costean y no frenan el costo confiable (se ven como «no se costea»).
--   · «Se vende tal cual» y «Pedir la ficha» crean la ficha por las funciones de la 246 con el permiso de quien liga:
--     owner y contador en la base, el manager como variante de su local. Deshacer retira la versión (retiro de la 292),
--     da de baja sus vínculos y apaga la ficha creada (inactiva: no se borra; el ingrediente creado queda en el glosario).
--   · Las funciones del jefe sobre preguntas (N8) se ejecutan SOLO con sesión (authenticated): por pedido del
--     coordinador nada de acá es ejecutable por anon. La tablet sin usuario necesitará un grant (con firma) en el PR 8.
--
--   · Un candado por código y por ingrediente (y local), en ligar y en deshacer, siempre en el mismo orden: lote → códigos →
--     ingredientes → productos → fichas (_inv_vinculo_candados). Dos personas a la vez: la segunda espera y ve lo de la primera.
--   · Con un producto que se cuenta por unidad, la conversión vale para el contenido con el que se cargó («1 unidad» puede
--     ser la caja entera): si cambia el contenido, también falta un dato.
--   · «Se vende tal cual» se rechaza si el ingrediente con ese nombre está ligado a otra cosa (nunca la cambia solo).
--   · Lo que alguien hizo después de un lote (otra fecha, otra versión, una revisión del jefe, otro código a la misma ficha)
--     deja esa fila como está al deshacer; lo mismo si lo anterior apunta a un producto o a una ficha que hoy está inactiva.
--
-- No toca: Caja ni cash_movements (I5), sagrados, cierres, inv_movimientos, inv_stock, inv_costos, la 291, las
-- funciones de la 246. No usa pg_net. Vuelta atrás: scripts/sql/298_rollback.sql. Pruebas, mutaciones y P2:
-- scripts/sql/298_pruebas.sql (+ .py). Dos personas a la vez: scripts/sql/298_concurrencia.py (solo base local).

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda298$
declare v_mal text;
begin
  if to_regclass('public.inv_receta_lotes') is null or to_regclass('public.inv_receta_retiros') is null
     or to_regprocedure('public._recetario_vigente(uuid,text,date)') is null or to_regprocedure('public._recetario_hoy()') is null
     or to_regprocedure('public._recetario_jefe(text,text,uuid,text)') is null then
    raise exception '298: falta la 292 (lotes, retiros, vigente, jefe): se para sin tocar nada';
  end if;
  if to_regprocedure('public.recetario_version_guardar(uuid,text,uuid,jsonb,jsonb)') is null
     or to_regprocedure('public.recetario_version_publicar(uuid,timestamptz)') is null
     or to_regprocedure('public.recetario_receta_guardar(uuid,text,text,text,uuid,boolean,text)') is null
     or to_regprocedure('public.recetario_insumo_guardar(uuid,text,text,text[],boolean)') is null
     or to_regclass('public.pos_productos') is null or to_regclass('public.inv_producto_lugar') is null
     or (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_productos'
          and column_name in ('unidad_base', 'contenido_base')) <> 2 then
    raise exception '298: falta la 246, la 198, la 222 o la 244: se para sin tocar nada';
  end if;
  if to_regclass('public.inv_receta_pos') is not null or to_regclass('public.inv_insumo_producto') is not null
     or to_regclass('public.inv_insumo_preguntas') is not null
     or to_regprocedure('public.inv_recetas_salud(text,integer)') is not null then
    raise exception '298: lo de la 298 ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version = '298') then
    raise exception '298: la 298 ya está en el ledger: se para sin tocar nada';
  end if;
  -- R13: las tres que se reemplazan tienen que ser las del repo (229, 229, 292 = staging, 21-dic)
  select string_agg(x.f, ', ') into v_mal
    from (values ('public._inv_freno_baja_articulo(uuid)', '5e5126a2265b0c8b9777aee1b430201e'),
                 ('public.inv_producto_activo(uuid,boolean)', 'e870b2af467252aa446d469bbb2c1484'),
                 ('public.inv_receta_lote_deshacer(uuid)', '54c2a2f6dae06604f896953ef13661ec')) x(f, h)
    left join pg_proc p on p.oid = to_regprocedure(x.f)
   where p.oid is null or md5(p.prosrc) <> x.h;
  if v_mal is not null then
    raise exception '298: cambió alguna función que se reemplaza (%): se para sin tocar nada', v_mal;
  end if;
end $guarda298$;

-- ── 1. Tablas ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_insumo_preguntas (
  id                  uuid        primary key,                     -- lo pone el cliente: un reintento no duplica
  location_id         text        not null references public.locations (id),
  area                text        not null check (area in ('barra', 'cocina')),
  insumo_id           uuid        not null references public.inv_receta_insumos (id),
  tipo                text        not null check (tipo in ('con_que_producto', 'peso_litro', 'peso_unidad', 'ml_unidad')),
  producto_id         uuid        references public.inv_productos (id),
  estado              text        not null default 'pendiente' check (estado in ('pendiente', 'respondida', 'anulada')),
  respuesta           jsonb       check (respuesta is null or jsonb_typeof(respuesta) = 'object'),
  preguntado_por      uuid        not null references auth.users (id),
  preguntado_en       timestamptz not null default now(),
  respondido_empleado uuid        references public.employees (id),
  respondido_aparato  uuid        references public.inv_dispositivos (id),
  respondido_perfil   uuid        references auth.users (id),
  respondido_en       timestamptz,
  anulado_por         uuid        references auth.users (id),
  anulado_en          timestamptz,
  check ((tipo = 'con_que_producto') = (producto_id is null)),
  check ((estado = 'respondida') = (respuesta is not null and respondido_en is not null)),
  check ((estado = 'anulada') = (anulado_en is not null and anulado_por is not null))
);
create unique index inv_insumo_preguntas_pendiente_uq on public.inv_insumo_preguntas
  (location_id, insumo_id, tipo, coalesce(producto_id, '00000000-0000-0000-0000-000000000000'::uuid)) where estado = 'pendiente';
create index inv_insumo_preguntas_local_idx on public.inv_insumo_preguntas (location_id, area, estado);

create table public.inv_receta_pos (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  pos_codigo    text        not null check (length(pos_codigo) between 1 and 40 and pos_codigo = btrim(pos_codigo)),
  destino       text        not null check (destino in ('receta', 'no_gasta')),
  receta_id     uuid        references public.inv_recetas (id),
  porciones     numeric     not null default 1 check (porciones > 0 and porciones <= 100),
  vigente_desde date,                                              -- vacío = desde siempre
  vigente       boolean     not null default true,
  nombre_pos    text        check (nombre_pos is null or length(nombre_pos) <= 200),
  sugerencia    text        check (sugerencia is null or sugerencia in ('mismo_nombre', 'se_parece', 'manual', 'tal_cual', 'pedir_ficha')),
  similitud     numeric     check (similitud is null or (similitud >= 0 and similitud <= 1)),
  lote_id       uuid        not null references public.inv_receta_lotes (id),
  creado_por    uuid        not null references auth.users (id),
  creado_en     timestamptz not null default now(),
  baja_por      uuid        references auth.users (id),
  baja_en       timestamptz,
  baja_lote     uuid        references public.inv_receta_lotes (id),
  check ((destino = 'receta') = (receta_id is not null)),
  check (vigente = (baja_en is null)),
  check ((baja_por is null) = (baja_en is null)),
  check (baja_lote is null or baja_en is not null)
);
create unique index inv_receta_pos_vigente_uq on public.inv_receta_pos
  (location_id, pos_codigo, coalesce(vigente_desde, '-infinity'::date)) where vigente;
create index inv_receta_pos_receta_idx on public.inv_receta_pos (receta_id) where vigente;
create index inv_receta_pos_lote_idx on public.inv_receta_pos (lote_id);

create table public.inv_insumo_producto (
  id                   uuid        primary key default gen_random_uuid(),
  location_id          text        not null references public.locations (id),
  insumo_id            uuid        not null references public.inv_receta_insumos (id),
  destino              text        not null check (destino in ('producto', 'no_se_compra')),
  producto_id          uuid        references public.inv_productos (id),
  rendimiento          numeric     not null default 1 check (rendimiento > 0 and rendimiento <= 1),   -- G-039: 0 < r ≤ 1
  rendimiento_revisado boolean     not null default false,
  conversion           numeric     check (conversion is null or (conversion > 0 and conversion <= 100000)),
  conversion_origen    text        check (conversion_origen is null or conversion_origen in ('gerencia', 'jefe')),
  insumo_base          text        not null check (insumo_base in ('g', 'ml', 'ud')),      -- las medidas al ligar: si cambian,
  producto_base        text        check (producto_base is null or producto_base in ('g', 'ml', 'ud')),  -- «falta un dato»
  producto_contenido   numeric,                                    -- solo con conversión y producto por unidad
  vigente_desde        date,                                       -- vacío = desde siempre (G-036: vigencia de N4)
  vigente              boolean     not null default true,
  sugerencia           text        check (sugerencia is null or sugerencia in ('mismo_nombre', 'se_parece', 'varios', 'jefe', 'manual', 'tal_cual')),
  pregunta_id          uuid        references public.inv_insumo_preguntas (id),
  lote_id              uuid        not null references public.inv_receta_lotes (id),
  creado_por           uuid        not null references auth.users (id),
  creado_en            timestamptz not null default now(),
  baja_por             uuid        references auth.users (id),
  baja_en              timestamptz,
  baja_lote            uuid        references public.inv_receta_lotes (id),
  check ((destino = 'producto') = (producto_id is not null)),
  check (destino = 'producto' or (conversion is null and rendimiento = 1)),
  check ((conversion is null) = (conversion_origen is null)),
  check (destino = 'producto' or producto_base is null),
  check (conversion is null or producto_base is not null),
  check ((producto_contenido is not null) = (conversion is not null and coalesce(producto_base, '') = 'ud')),
  check (vigente = (baja_en is null)),
  check ((baja_por is null) = (baja_en is null)),
  check (baja_lote is null or baja_en is not null)
);
create unique index inv_insumo_producto_vigente_uq on public.inv_insumo_producto
  (location_id, insumo_id, coalesce(producto_id, '00000000-0000-0000-0000-000000000000'::uuid),
   coalesce(vigente_desde, '-infinity'::date)) where vigente;
create index inv_insumo_producto_producto_idx on public.inv_insumo_producto (producto_id) where vigente;
create index inv_insumo_producto_insumo_idx on public.inv_insumo_producto (location_id, insumo_id) where vigente;
create index inv_insumo_producto_lote_idx on public.inv_insumo_producto (lote_id);

-- Candados: un vínculo solo se da de baja o se repone (nada más cambia); ninguno se borra. Una pregunta solo pasa de
-- pendiente a respondida o anulada, una vez. Nada se vacía. Y el local manda: el código y el producto son de ese local.
create function public._inv_vinculo_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    raise exception '%: un vínculo no se borra (se da de baja)', tg_table_name using errcode = '42501';
  end if;
  if (to_jsonb(new) - array['vigente', 'baja_por', 'baja_en', 'baja_lote'])
     is distinct from (to_jsonb(old) - array['vigente', 'baja_por', 'baja_en', 'baja_lote'])
     or new.vigente = old.vigente then
    raise exception '%: un vínculo solo se da de baja o se repone', tg_table_name using errcode = '42501';
  end if;
  return new;
end $$;
create function public._inv_vinculo_local()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'inv_receta_pos' then
    if not exists (select 1 from public.pos_productos p where p.local = new.location_id and p.codigo = new.pos_codigo) then
      raise exception 'ese código no es de lo que se vende en este local' using errcode = '22023';
    end if;
  elsif new.producto_id is not null
        and not exists (select 1 from public.inv_productos p where p.id = new.producto_id and p.location_id = new.location_id) then
    raise exception 'ese producto no es de este local' using errcode = '22023';
  end if;
  return new;
end $$;
create function public._inv_pregunta_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'inv_insumo_preguntas: una pregunta no se borra (se anula)' using errcode = '42501';
  end if;
  if old.estado <> 'pendiente' or new.estado = 'pendiente'
     or (to_jsonb(new) - array['estado', 'respuesta', 'respondido_empleado', 'respondido_aparato', 'respondido_perfil',
                               'respondido_en', 'anulado_por', 'anulado_en'])
        is distinct from (to_jsonb(old) - array['estado', 'respuesta', 'respondido_empleado', 'respondido_aparato',
                                                'respondido_perfil', 'respondido_en', 'anulado_por', 'anulado_en']) then
    raise exception 'inv_insumo_preguntas: una pregunta solo se responde o se anula, una vez' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._inv_vinculo_candado() from public, anon, authenticated;
revoke all on function public._inv_vinculo_local() from public, anon, authenticated;
revoke all on function public._inv_pregunta_candado() from public, anon, authenticated;
create trigger trg_inv_receta_pos_candado before update or delete on public.inv_receta_pos
  for each row execute function public._inv_vinculo_candado();
create trigger trg_inv_insumo_producto_candado before update or delete on public.inv_insumo_producto
  for each row execute function public._inv_vinculo_candado();
create trigger trg_inv_receta_pos_local before insert on public.inv_receta_pos
  for each row execute function public._inv_vinculo_local();
create trigger trg_inv_insumo_producto_local before insert on public.inv_insumo_producto
  for each row execute function public._inv_vinculo_local();
create trigger trg_inv_insumo_preguntas_candado before update or delete on public.inv_insumo_preguntas
  for each row execute function public._inv_pregunta_candado();
create trigger trg_inv_receta_pos_sin_truncate before truncate on public.inv_receta_pos
  for each statement execute function public._recetario_sin_truncate();
create trigger trg_inv_insumo_producto_sin_truncate before truncate on public.inv_insumo_producto
  for each statement execute function public._recetario_sin_truncate();
create trigger trg_inv_insumo_preguntas_sin_truncate before truncate on public.inv_insumo_preguntas
  for each statement execute function public._recetario_sin_truncate();

do $rls298$
declare t text;
begin
  foreach t in array array['inv_receta_pos', 'inv_insumo_producto', 'inv_insumo_preguntas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $rls298$;
comment on table public.inv_receta_pos is
  'Mig 298 (N3). «Este código del PoS, en este local, es esta ficha» o «no gasta producto». Con fecha; se da de baja, no se borra. Sin plata. Escribe solo inv_receta_pos_lote.';
comment on table public.inv_insumo_producto is
  'Mig 298 (N4). «Este ingrediente, en este local, es este producto» o «no se compra», con aprovechamiento (0<r≤1) y conversión (vacía = misma medida o falta el dato; nunca 1). Sin plata. Escribe solo inv_insumo_producto_lote.';
comment on table public.inv_insumo_preguntas is
  'Mig 298 (N8). Pregunta de gerencia al jefe sobre un ingrediente. La respuesta no liga nada: vuelve como sugerencia.';

-- ── 2. Lecturas internas: qué vínculo vale un día y qué da una unidad de stock ──────────────────────────────────────
-- ¿Cambió la medida desde que se ligó? La del ingrediente o la del producto; y, con conversión y producto por unidad, el
-- contenido (lo que pesa «1 unidad» se cargó para ese contenido). Un producto que no tenía contenido y ahora sí no «cambió».
create function public._inv_vinculo_cambio_medida(p_ins_base text, p_prod_base text, p_contenido numeric, p_conversion numeric,
                                                  p_ins_ligada text, p_prod_ligada text, p_contenido_ligado numeric)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p_ins_ligada is distinct from p_ins_base
      or (p_prod_ligada is not null and p_prod_ligada is distinct from p_prod_base)
      or (p_conversion is not null and p_prod_base = 'ud' and p_contenido_ligado is distinct from p_contenido)
$$;

-- Una unidad de stock da contenido × conversión × aprovechamiento unidades base del ingrediente, ya limpias (§3.3 punto 3).
-- Misma medida: la conversión no se usa. Medidas distintas sin conversión, o una medida que cambió desde que se ligó: null
-- («falta un dato»). NUNCA se asume 1 (RC-6).
create function public._inv_vinculo_factor(p_ins_base text, p_prod_base text, p_contenido numeric, p_conversion numeric,
                                           p_rendimiento numeric, p_ins_ligada text, p_prod_ligada text, p_contenido_ligado numeric)
returns numeric language sql immutable set search_path = public, pg_temp as $$
  select case when p_ins_base is null or p_prod_base is null or p_contenido is null or p_contenido <= 0
                   or p_rendimiento is null or p_rendimiento <= 0 or p_rendimiento > 1 then null
              when public._inv_vinculo_cambio_medida(p_ins_base, p_prod_base, p_contenido, p_conversion,
                                                     p_ins_ligada, p_prod_ligada, p_contenido_ligado) then null
              when p_ins_base = p_prod_base then p_contenido * p_rendimiento
              when p_conversion is null then null
              else p_contenido * p_conversion * p_rendimiento end
$$;

-- El vínculo de un código que vale un día: el vigente con la fecha más nueva que no pase de ese día; si ese día todavía
-- no había ninguno, el primero (vale desde siempre, §3.3 punto 2).
create function public._inv_receta_pos_vigente(p_local text, p_codigo text, p_dia date)
returns setof public.inv_receta_pos language sql stable security definer set search_path = public, pg_temp as $$
  select p.* from public.inv_receta_pos p
   where p.location_id = p_local and p.pos_codigo = p_codigo and p.vigente
   order by (coalesce(p.vigente_desde, '-infinity'::date) <= p_dia) desc,
            case when coalesce(p.vigente_desde, '-infinity'::date) <= p_dia then p.vigente_desde end desc nulls last,
            p.vigente_desde asc nulls first
   limit 1
$$;

-- Los productos de un ingrediente que valen un día: el JUEGO vigente con la fecha más nueva que no pase de ese día; si
-- no había ninguno, el primero. Todas las filas de ese juego (varios productos para un ingrediente).
create function public._inv_insumo_vinculos(p_local text, p_insumo uuid, p_dia date)
returns setof public.inv_insumo_producto language sql stable security definer set search_path = public, pg_temp as $$
  with v as (select * from public.inv_insumo_producto x
              where x.location_id = p_local and x.insumo_id = p_insumo and x.vigente),
  k as (select coalesce(max(coalesce(vigente_desde, '-infinity'::date)) filter (where coalesce(vigente_desde, '-infinity'::date) <= p_dia),
                        min(coalesce(vigente_desde, '-infinity'::date))) as slot from v)
  select v.* from v, k where coalesce(v.vigente_desde, '-infinity'::date) = k.slot
$$;

-- Desde qué fecha es el juego de un ingrediente que vale un día (-infinity = desde siempre; null = no hay ninguno). «Vale ese
-- día o después» = las filas vigentes con esa fecha o una posterior.
create function public._inv_insumo_desde(p_local text, p_insumo uuid, p_dia date)
returns date language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(max(coalesce(w.vigente_desde, '-infinity'::date)) filter (where coalesce(w.vigente_desde, '-infinity'::date) <= p_dia),
                  min(coalesce(w.vigente_desde, '-infinity'::date)))
    from public.inv_insumo_producto w where w.location_id = p_local and w.insumo_id = p_insumo and w.vigente
$$;

-- Los candados de un lote (ligar y deshacer), hasta el fin de la transacción y siempre en el mismo orden: primero los códigos,
-- después los ingredientes; cada grupo ordenado. Así dos lotes con las mismas filas en otro orden no se traban entre sí.
create function public._inv_vinculo_llave(p_local text, p_tipo text, p_clave text)
returns bigint language sql immutable set search_path = public, pg_temp as $$
  select hashtextextended('inv-vinculo:' || p_tipo || '|' || p_local || '|' || p_clave, 298)
$$;
create function public._inv_vinculo_candados(p_local text, p_codigos text[], p_insumos uuid[])
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare k bigint;
begin
  for k in select distinct public._inv_vinculo_llave(p_local, 'codigo', c) from unnest(p_codigos) c where c is not null order by 1 loop
    perform pg_advisory_xact_lock(k);
  end loop;
  for k in select distinct public._inv_vinculo_llave(p_local, 'insumo', u::text) from unnest(p_insumos) u where u is not null order by 1 loop
    perform pg_advisory_xact_lock(k);
  end loop;
end $$;

-- Gerencia de ese local (owner, contador, manager con locales estrictos D-G28-3) y cuenta activa. Si no: 42501.
create function public._inv_vinculos_rol(p_local text)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_rol text := coalesce(public._recetario_rol(), '');
begin
  if auth.uid() is null or v_rol not in ('owner', 'contador', 'manager')
     or not exists (select 1 from public.profiles pf where pf.id = auth.uid() and pf.is_active)
     or p_local is null or not (p_local = any (public._recetario_mis_locales())) then
    raise exception 'Solo gerencia de ese local liga lo que se vende y los ingredientes' using errcode = '42501';
  end if;
  return v_rol;
end $$;

-- Avisos de una conversión (preguntan, no bloquean, §2.5): un litro que pese menos de 500 g o más de 1 600 g; una unidad
-- de menos de 1 g. Las densidades por familia (G-039) refinan el aviso en la pantalla del PR 8.
create function public._inv_conversion_avisos(p_ins_base text, p_prod_base text, p_conversion numeric)
returns text[] language sql immutable set search_path = public, pg_temp as $$
  select case
    when p_conversion is null then '{}'::text[]
    when p_ins_base = 'g' and p_prod_base = 'ml' and (p_conversion < 0.5 or p_conversion > 1.6) then array['densidad_rara']
    when p_ins_base = 'ml' and p_prod_base = 'g' and (1 / p_conversion < 0.5 or 1 / p_conversion > 1.6) then array['densidad_rara']
    when p_ins_base = 'g' and p_prod_base = 'ud' and p_conversion < 1 then array['unidad_muy_liviana']
    when p_ins_base = 'ud' and p_prod_base = 'g' and 1 / p_conversion < 1 then array['unidad_muy_liviana']
    else '{}'::text[] end
$$;

-- ── 3. Ligar lo que se vende, en lote (§2.4) ───────────────────────────────────────────────────────────────────────
-- p_lote: id del cliente (el mismo lote otra vez devuelve lo mismo, «repetido»). p_filas: lista de
--   { codigo, destino: receta | no_gasta | tal_cual | pedir_ficha, receta_id?, porciones?, desde?, sugerencia?,
--     similitud?, producto_id?, cantidad?, unidad?, area?, nombre? }
-- Cada fila se valida en la base y va en su subtransacción: una rechazada no frena al resto. Por fila: ligado ·
-- ya_estaba (el mismo vínculo ya vale en ese lugar) · rechazado (motivo). Ligar reemplaza los vínculos vigentes del código
-- con fecha igual o posterior a «desde» (vacío = todos): quedan dados de baja POR ESTE LOTE (el deshacer los repone).
create function public.inv_receta_pos_lote(p_lote uuid, p_local text, p_filas jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_rol text; v_lote public.inv_receta_lotes; x jsonb; i int := 0; v_fila jsonb;
  v_filas jsonb := '[]'; v_cod text; v_dest text; v_desde date; v_porc numeric; v_rec uuid; v_nom text; v_sug text;
  v_sim numeric; v_ant uuid[]; v_nuevo uuid; v_creados jsonb; v_prod public.inv_productos; v_u text; v_base text;
  v_cant numeric; v_area text; v_ins uuid; v_ins_base text; v_ins_nuevo boolean; v_amb text; v_ver uuid; v_pub jsonb;
  v_vin uuid; v_slot date; v_ins_activo boolean; v_avisos text[]; v_estaba uuid;
begin
  v_rol := public._inv_vinculos_rol(p_local);
  if p_lote is null or jsonb_typeof(p_filas) is distinct from 'array' or jsonb_array_length(p_filas) not between 1 and 1000 then
    raise exception 'falta el lote o las filas (1000 como máximo)' using errcode = '22023';
  end if;
  -- el mismo lote dos veces a la vez (doble toque): el segundo espera y contesta «repetido»
  perform pg_advisory_xact_lock(public._inv_vinculo_llave('', 'lote', p_lote::text));
  select * into v_lote from public.inv_receta_lotes where id = p_lote;
  if found then
    if v_lote.hecho_por <> v_uid or v_lote.tipo <> 'venta' or v_lote.location_id <> p_local then
      raise exception 'id del lote repetido' using errcode = '22023';
    end if;
    return coalesce(v_lote.resultado, '{}'::jsonb) || jsonb_build_object('repetido', true);
  end if;
  insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (p_lote, p_local, 'venta', v_uid);
  -- candados: códigos, ingredientes que ya tienen el nombre del producto de un «tal cual», productos y fichas (en ese orden)
  perform public._inv_vinculo_candados(p_local,
    array(select btrim(e->>'codigo') from jsonb_array_elements(p_filas) e),
    array(select i2.id from public.inv_receta_insumos i2 where lower(btrim(i2.nombre)) in (
            select lower(btrim(left(p.nombre, 120))) from public.inv_productos p
             where p.location_id = p_local and p.id::text in (select lower(e->>'producto_id') from jsonb_array_elements(p_filas) e
                                                               where e->>'destino' = 'tal_cual'))));
  perform 1 from public.inv_productos p
    where p.location_id = p_local and p.id::text in (select lower(e->>'producto_id') from jsonb_array_elements(p_filas) e where e->>'destino' = 'tal_cual')
    order by p.id for share;
  perform 1 from public.inv_recetas r where r.id::text in (select lower(e->>'receta_id') from jsonb_array_elements(p_filas) e)
    order by r.id for key share;

  for x in select value from jsonb_array_elements(p_filas) loop
    i := i + 1;
    v_cod := nullif(btrim(coalesce(x->>'codigo', '')), '');
    v_fila := jsonb_build_object('i', i, 'codigo', v_cod);
    begin
      if jsonb_typeof(x) <> 'object' or v_cod is null or length(v_cod) > 40 then
        raise exception using errcode = 'P0298', message = 'falta_codigo';
      end if;
      select p.nombre into v_nom from public.pos_productos p where p.local = p_local and p.codigo = v_cod;
      if not found then
        raise exception using errcode = 'P0298', message = 'no_es_de_este_local';
      end if;
      v_dest := x->>'destino';
      if v_dest is null or v_dest not in ('receta', 'no_gasta', 'tal_cual', 'pedir_ficha') then
        raise exception using errcode = 'P0298', message = 'destino_desconocido';
      end if;
      v_desde := case when nullif(x->>'desde', '') is not null then (x->>'desde')::date end;
      v_porc := case when jsonb_typeof(x->'porciones') = 'number' then (x->>'porciones')::numeric else 1 end;
      if v_porc <= 0 or v_porc > 100 then raise exception using errcode = 'P0298', message = 'porciones'; end if;
      v_sug := case when x->>'sugerencia' in ('mismo_nombre', 'se_parece', 'manual') then x->>'sugerencia' else 'manual' end;
      v_sim := case when jsonb_typeof(x->'similitud') = 'number' and (x->>'similitud')::numeric between 0 and 1
                    then (x->>'similitud')::numeric end;
      v_slot := coalesce(v_desde, '-infinity'::date);
      v_rec := null; v_creados := null; v_avisos := '{}'; v_estaba := null;

      if v_dest = 'receta' then
        v_rec := case when coalesce(x->>'receta_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                      then (x->>'receta_id')::uuid end;
        if v_rec is null or not exists (select 1 from public.inv_recetas r where r.id = v_rec and r.activa) then
          raise exception using errcode = 'P0298', message = 'ficha_no_existe';
        end if;
      end if;

      -- «ya estaba»: el mismo vínculo ya vale en ese lugar y no hay otro con fecha posterior que este lote daría de baja
      if v_dest in ('receta', 'no_gasta')
         and exists (select 1 from public.inv_receta_pos p
                      where p.location_id = p_local and p.pos_codigo = v_cod and p.vigente
                        and coalesce(p.vigente_desde, '-infinity'::date) = v_slot
                        and p.destino = v_dest and p.receta_id is not distinct from v_rec and p.porciones = v_porc)
         and not exists (select 1 from public.inv_receta_pos p
                          where p.location_id = p_local and p.pos_codigo = v_cod and p.vigente
                            and coalesce(p.vigente_desde, '-infinity'::date) > v_slot) then
        v_filas := v_filas || jsonb_build_array(v_fila || '{"resultado":"ya_estaba"}');
        continue;
      end if;

      if v_dest = 'tal_cual' then
        -- una ficha de una línea («1 botella», «150 ml de la botella»), su ingrediente y el vínculo con el producto
        select * into v_prod from public.inv_productos p
         where p.id = case when coalesce(x->>'producto_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                           then (x->>'producto_id')::uuid end;
        if not found or v_prod.location_id <> p_local or not v_prod.activo then
          raise exception using errcode = 'P0298', message = 'producto_no_es_de_este_local';
        end if;
        v_u := x->>'unidad';
        v_cant := case when jsonb_typeof(x->'cantidad') = 'number' then (x->>'cantidad')::numeric end;
        select u.base into v_base from public._recetario_unidad(v_u) u;
        if v_base is null or v_cant is null or v_cant <= 0 or v_cant > 100000 then
          raise exception using errcode = 'P0298', message = 'cantidad_o_unidad';
        end if;
        v_area := coalesce(nullif(x->>'area', ''), case when v_prod.area in ('barra', 'cocina', 'sushi') then v_prod.area end);
        if v_area is null or v_area not in ('barra', 'cocina', 'sushi') then
          raise exception using errcode = 'P0298', message = 'falta_area';
        end if;
        select i2.id, i2.unidad_base, i2.activo into v_ins, v_ins_base, v_ins_activo from public.inv_receta_insumos i2
         where lower(btrim(i2.nombre)) = lower(btrim(left(v_prod.nombre, 120)));
        if v_ins is not null and v_ins_base <> v_base then
          raise exception using errcode = 'P0298', message = 'ingrediente_existe_con_otra_medida';
        end if;
        v_ins_nuevo := v_ins is null;
        if not v_ins_nuevo then
          if not v_ins_activo then
            raise exception using errcode = 'P0298', message = 'ingrediente_inactivo';
          end if;
          -- ya tiene su candado, salvo que haya nacido recién: ahí se pide sin esperar (esperar acá rompería el orden)
          if not pg_try_advisory_xact_lock(public._inv_vinculo_llave(p_local, 'insumo', v_ins::text)) then
            raise exception using errcode = 'P0298', message = 'otra_persona_esta_ligando_ese_ingrediente';
          end if;
          -- la ficha usaría lo que el ingrediente tiene ligado: si desde esa fecha no es SOLO este producto, no se liga
          if exists (select 1 from public.inv_insumo_producto w
                      where w.location_id = p_local and w.insumo_id = v_ins and w.vigente
                        and coalesce(w.vigente_desde, '-infinity'::date) >= public._inv_insumo_desde(p_local, v_ins, v_slot)
                        and w.producto_id is distinct from v_prod.id) then
            raise exception using errcode = 'P0298', message = 'ingrediente_ligado_a_otro_producto';
          end if;
          -- «ya estaba»: el código ya es una ficha de reventa publicada con esa misma línea (y el ingrediente, ligado)
          select p.receta_id into v_estaba
            from public.inv_receta_pos p join public.inv_recetas r on r.id = p.receta_id and r.activa and r.tipo = 'reventa'
            join public.inv_receta_lineas l on l.version_id = public._recetario_vigente(p.receta_id, p_local, greatest(v_slot, public._recetario_hoy()))
           where p.location_id = p_local and p.pos_codigo = v_cod and p.vigente and p.porciones = v_porc
             and coalesce(p.vigente_desde, '-infinity'::date) = v_slot
             and l.insumo_id = v_ins and l.cantidad = v_cant and l.unidad = v_u
             and exists (select 1 from public.inv_insumo_producto w where w.location_id = p_local and w.insumo_id = v_ins and w.vigente)
             and not exists (select 1 from public.inv_receta_pos q where q.location_id = p_local and q.pos_codigo = v_cod and q.vigente
                                and coalesce(q.vigente_desde, '-infinity'::date) > v_slot);
          if v_estaba is not null then
            v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'ya_estaba', 'receta', v_estaba));
            continue;
          end if;
        end if;
        if v_ins_nuevo then
          v_ins := public.recetario_insumo_guardar(null, left(btrim(v_prod.nombre), 120), v_base, '{}'::text[], true);
        end if;
        v_rec := public.recetario_receta_guardar(null, left(btrim(coalesce(nullif(x->>'nombre', ''), v_nom)), 120), v_area, 'reventa');
        v_amb := case when v_rol in ('owner', 'contador') then null else p_local end;
        v_ver := public.recetario_version_guardar(v_rec, v_amb, null,
                   jsonb_build_object('nota_cambio', 'Se vende tal cual (ligar lo que se vende)'),
                   jsonb_build_array(jsonb_build_object('insumo_id', v_ins, 'cantidad', v_cant, 'unidad', v_u)));
        v_pub := public.recetario_version_publicar(v_ver, null);
        v_ver := (v_pub->>'version_id')::uuid;
        v_vin := null;
        if not exists (select 1 from public.inv_insumo_producto w where w.location_id = p_local and w.insumo_id = v_ins and w.vigente) then
          insert into public.inv_insumo_producto (location_id, insumo_id, destino, producto_id, insumo_base, producto_base, sugerencia, lote_id, creado_por)
          values (p_local, v_ins, 'producto', v_prod.id, v_base, v_prod.unidad_base, 'tal_cual', p_lote, v_uid) returning id into v_vin;
        end if;
        -- se liga igual, pero dice si la línea todavía no costea
        if v_prod.unidad_base is null or v_prod.contenido_base is null then
          v_avisos := array['producto_sin_contenido'];
        elsif exists (select 1 from public._inv_insumo_vinculos(p_local, v_ins, greatest(v_slot, public._recetario_hoy())) w
                       where public._inv_vinculo_factor(v_base, v_prod.unidad_base, v_prod.contenido_base, w.conversion, w.rendimiento,
                                                        w.insumo_base, w.producto_base, w.producto_contenido) is null) then
          v_avisos := array['falta_conversion'];
        end if;
        v_creados := jsonb_strip_nulls(jsonb_build_object('receta', v_rec, 'version', v_ver, 'vinculo_insumo', v_vin,
                       'insumo', case when v_ins_nuevo then v_ins end, 'insumo_usado', v_ins));
        v_sug := 'tal_cual';
        v_dest := 'receta';
      elsif v_dest = 'pedir_ficha' then
        -- ficha vacía con el nombre del PoS: le aparece al jefe en «Sin escribir» con su parte de la venta
        v_area := nullif(x->>'area', '');
        if v_area is null or v_area not in ('barra', 'cocina', 'sushi') then
          raise exception using errcode = 'P0298', message = 'falta_area';
        end if;
        -- «ya estaba»: el código ya apunta a una ficha pedida, de esa área y todavía sin escribir
        select p.receta_id into v_estaba
          from public.inv_receta_pos p join public.inv_recetas r on r.id = p.receta_id and r.activa and r.area = v_area
         where p.location_id = p_local and p.pos_codigo = v_cod and p.vigente and p.sugerencia = 'pedir_ficha' and p.porciones = v_porc
           and coalesce(p.vigente_desde, '-infinity'::date) = v_slot
           and not exists (select 1 from public.inv_receta_versiones w where w.receta_id = r.id)
           and not exists (select 1 from public.inv_receta_pos q where q.location_id = p_local and q.pos_codigo = v_cod and q.vigente
                              and coalesce(q.vigente_desde, '-infinity'::date) > v_slot);
        if v_estaba is not null then
          v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'ya_estaba', 'receta', v_estaba));
          continue;
        end if;
        v_rec := public.recetario_receta_guardar(null, left(btrim(coalesce(nullif(x->>'nombre', ''), v_nom)), 120), v_area, 'plato');
        v_creados := jsonb_build_object('receta', v_rec);
        v_sug := 'pedir_ficha';
        v_dest := 'receta';
      end if;

      with b as (
        update public.inv_receta_pos p set vigente = false, baja_por = v_uid, baja_en = now(), baja_lote = p_lote
         where p.location_id = p_local and p.pos_codigo = v_cod and p.vigente
           and coalesce(p.vigente_desde, '-infinity'::date) >= v_slot
        returning p.id)
      select coalesce(array_agg(id order by id), '{}') into v_ant from b;
      insert into public.inv_receta_pos (location_id, pos_codigo, destino, receta_id, porciones, vigente_desde, nombre_pos,
                                         sugerencia, similitud, lote_id, creado_por)
      values (p_local, v_cod, v_dest, v_rec, v_porc, v_desde, left(v_nom, 200), v_sug, v_sim, p_lote, v_uid)
      returning id into v_nuevo;
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_strip_nulls(jsonb_build_object(
                   'resultado', 'ligado', 'nuevo', v_nuevo, 'anteriores', to_jsonb(v_ant), 'receta', v_rec, 'creados', v_creados,
                   'avisos', case when cardinality(v_avisos) > 0 then to_jsonb(v_avisos) end)));
    exception when others then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object(
                   'resultado', 'rechazado',
                   'motivo', case when sqlstate = 'P0298' then sqlerrm else 'error' end,
                   'detalle', case when sqlstate = 'P0298' then null else left(sqlstate || ': ' || sqlerrm, 300) end));
    end;
  end loop;

  v_pub := jsonb_build_object('lote', p_lote, 'tipo', 'venta', 'filas', v_filas,
             'ligados', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' = 'ligado'),
             'ya_estaban', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' = 'ya_estaba'),
             'rechazados', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' = 'rechazado'),
             'repetido', false);
  update public.inv_receta_lotes set filas = v_filas, resultado = v_pub where id = p_lote;
  return v_pub;
end $$;

-- ── 4. Ligar ingredientes, en lote (§2.5) ──────────────────────────────────────────────────────────────────────────
-- p_filas: lista de { insumo_id, destino: producto | no_se_compra, productos: [{ producto_id, rendimiento?, conversion? }],
--   desde?, sugerencia?, pregunta_id?, conversion_origen? (gerencia | jefe) }
-- Cada fila fija el JUEGO de productos del ingrediente desde «desde» (reemplaza los vigentes con fecha igual o posterior).
-- Medidas distintas sin conversión: se liga igual («falta un dato»: aviso falta_conversion; esa línea no costea).
-- Misma medida: la conversión no se guarda. «Cuánto se aprovecha» lo fijan dueño y contador (D-RI-5): el manager deja
-- el que había (o 100 %); si manda otro, la fila se rechaza.
create function public.inv_insumo_producto_lote(p_lote uuid, p_local text, p_filas jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid(); v_rol text; v_lote public.inv_receta_lotes; x jsonb; y jsonb; i int := 0; v_fila jsonb;
  v_filas jsonb := '[]'; v_ins public.inv_receta_insumos; v_dest text; v_desde date; v_slot date; v_sug text;
  v_preg uuid; v_orig text; v_juego jsonb; v_prod public.inv_productos; v_r numeric; v_rev boolean; v_conv numeric;
  v_prev public.inv_insumo_producto; v_avisos text[]; v_ant uuid[]; v_nuevos uuid[]; v_id uuid; v_res jsonb; v_n int;
begin
  v_rol := public._inv_vinculos_rol(p_local);
  if p_lote is null or jsonb_typeof(p_filas) is distinct from 'array' or jsonb_array_length(p_filas) not between 1 and 1000 then
    raise exception 'falta el lote o las filas (1000 como máximo)' using errcode = '22023';
  end if;
  -- el mismo lote dos veces a la vez (doble toque): el segundo espera y contesta «repetido»
  perform pg_advisory_xact_lock(public._inv_vinculo_llave('', 'lote', p_lote::text));
  select * into v_lote from public.inv_receta_lotes where id = p_lote;
  if found then
    if v_lote.hecho_por <> v_uid or v_lote.tipo <> 'ingredientes' or v_lote.location_id <> p_local then
      raise exception 'id del lote repetido' using errcode = '22023';
    end if;
    return coalesce(v_lote.resultado, '{}'::jsonb) || jsonb_build_object('repetido', true);
  end if;
  insert into public.inv_receta_lotes (id, location_id, tipo, hecho_por) values (p_lote, p_local, 'ingredientes', v_uid);
  -- candados: ingredientes y después productos (una baja de producto en curso espera, o la espera este lote y la ve)
  perform public._inv_vinculo_candados(p_local, '{}', array(select i2.id from public.inv_receta_insumos i2
    where i2.id::text in (select lower(e->>'insumo_id') from jsonb_array_elements(p_filas) e)));
  perform 1 from public.inv_productos p
    where p.location_id = p_local and p.id::text in (
      select lower(z->>'producto_id') from jsonb_array_elements(p_filas) e
       cross join lateral jsonb_array_elements(case when jsonb_typeof(e->'productos') = 'array' then e->'productos' else '[]' end) z)
    order by p.id for share;

  for x in select value from jsonb_array_elements(p_filas) loop
    i := i + 1;
    v_fila := jsonb_build_object('i', i, 'insumo', x->'insumo_id');
    begin
      if jsonb_typeof(x) <> 'object'
         or coalesce(x->>'insumo_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception using errcode = 'P0298', message = 'falta_ingrediente';
      end if;
      -- uno inactivo se puede RELIGAR (si no, el producto que tenía ligado quedaría trabado), no ligar por primera vez
      select * into v_ins from public.inv_receta_insumos i2 where i2.id = (x->>'insumo_id')::uuid
         and (i2.activo or exists (select 1 from public.inv_insumo_producto w where w.location_id = p_local and w.insumo_id = i2.id and w.vigente));
      if not found then raise exception using errcode = 'P0298', message = 'ingrediente_no_existe'; end if;
      v_dest := x->>'destino';
      if v_dest is null or v_dest not in ('producto', 'no_se_compra') then
        raise exception using errcode = 'P0298', message = 'destino_desconocido';
      end if;
      -- la medida que vio quien liga (opcional): si ya no es esa, no se guarda nada
      if x->>'insumo_base' is not null and x->>'insumo_base' <> v_ins.unidad_base then
        raise exception using errcode = 'P0298', message = 'cambio_la_medida';
      end if;
      v_desde := case when nullif(x->>'desde', '') is not null then (x->>'desde')::date end;
      v_slot := coalesce(v_desde, '-infinity'::date);
      v_sug := case when x->>'sugerencia' in ('mismo_nombre', 'se_parece', 'varios', 'jefe', 'manual') then x->>'sugerencia' else 'manual' end;
      v_orig := case when x->>'conversion_origen' = 'jefe' then 'jefe' else 'gerencia' end;
      v_preg := null;
      if nullif(x->>'pregunta_id', '') is not null then
        select q.id into v_preg from public.inv_insumo_preguntas q
         where q.id::text = x->>'pregunta_id' and q.location_id = p_local and q.insumo_id = v_ins.id;
        if v_preg is null then raise exception using errcode = 'P0298', message = 'pregunta_no_es_de_este_ingrediente'; end if;
      end if;

      -- el juego normalizado: [{producto_id, rendimiento, revisado, conversion, origen}] (no_se_compra: una fila vacía)
      v_juego := '[]'; v_avisos := '{}';
      if v_dest = 'no_se_compra' then
        v_juego := jsonb_build_array(jsonb_build_object('producto_id', null, 'rendimiento', 1, 'revisado', false, 'conversion', null, 'origen', null));
      else
        if jsonb_typeof(x->'productos') is distinct from 'array' or jsonb_array_length(x->'productos') not between 1 and 10 then
          raise exception using errcode = 'P0298', message = 'faltan_productos';
        end if;
        for y in select value from jsonb_array_elements(x->'productos') loop
          select * into v_prod from public.inv_productos p
           where p.id = case when coalesce(y->>'producto_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                             then (y->>'producto_id')::uuid end;
          if not found or v_prod.location_id <> p_local then
            raise exception using errcode = 'P0298', message = 'producto_no_es_de_este_local';
          end if;
          if not v_prod.activo then raise exception using errcode = 'P0298', message = 'producto_inactivo'; end if;
          if exists (select 1 from jsonb_array_elements(v_juego) j where j->>'producto_id' = v_prod.id::text) then
            raise exception using errcode = 'P0298', message = 'producto_repetido';
          end if;
          if y->>'producto_base' is not null and y->>'producto_base' is distinct from v_prod.unidad_base then
            raise exception using errcode = 'P0298', message = 'cambio_la_medida';
          end if;
          -- el que había para este ingrediente y producto en ese lugar (para el manager y para «revisado»). Si hoy no está
          -- ligado, el último aprovechamiento REVISADO que tuvo: sacar y volver a poner un producto no lo borra (uno de un
          -- lote deshecho no cuenta: ese lote no pasó)
          select * into v_prev from public.inv_insumo_producto w
           where w.location_id = p_local and w.insumo_id = v_ins.id and w.producto_id = v_prod.id
             and (w.vigente or (w.rendimiento_revisado and w.baja_lote is distinct from w.lote_id))
           order by w.vigente desc, case when w.vigente then coalesce(w.vigente_desde, '-infinity'::date) <= v_slot end desc nulls last,
                    case when w.vigente then w.vigente_desde end desc nulls last, w.creado_en desc, w.baja_en desc nulls last
           limit 1;
          if y ? 'rendimiento' and jsonb_typeof(y->'rendimiento') <> 'null' then
            v_r := case when jsonb_typeof(y->'rendimiento') = 'number' then (y->>'rendimiento')::numeric end;
            if v_r is null or v_r <= 0 or v_r > 1 then
              raise exception using errcode = 'P0298', message = 'aprovechamiento_fuera_de_rango';
            end if;
            if v_rol = 'manager' and v_r <> coalesce(v_prev.rendimiento, 1) then
              raise exception using errcode = 'P0298', message = 'aprovechamiento_lo_fijan_dueno_y_contador';
            end if;
            v_rev := case when v_rol = 'manager' then coalesce(v_prev.rendimiento_revisado, false) else true end;
          else
            v_r := coalesce(v_prev.rendimiento, 1); v_rev := coalesce(v_prev.rendimiento_revisado, false);
          end if;
          v_conv := null;
          if v_prod.unidad_base is null or v_prod.contenido_base is null then
            v_avisos := v_avisos || 'producto_sin_contenido'::text;
          end if;
          if v_prod.unidad_base is not null and v_prod.unidad_base <> v_ins.unidad_base then
            if y ? 'conversion' and jsonb_typeof(y->'conversion') <> 'null' then
              v_conv := case when jsonb_typeof(y->'conversion') = 'number' then (y->>'conversion')::numeric end;
              if v_conv is null or v_conv <= 0 or v_conv > 100000 then
                raise exception using errcode = 'P0298', message = 'conversion_fuera_de_rango';
              end if;
              v_avisos := v_avisos || public._inv_conversion_avisos(v_ins.unidad_base, v_prod.unidad_base, v_conv);
            else
              v_avisos := v_avisos || 'falta_conversion'::text;
            end if;
          end if;
          v_juego := v_juego || jsonb_build_array(jsonb_build_object('producto_id', v_prod.id, 'rendimiento', v_r, 'revisado', v_rev,
                       'conversion', v_conv, 'origen', case when v_conv is not null then v_orig end, 'base', v_prod.unidad_base,
                       'contenido', case when v_conv is not null and v_prod.unidad_base = 'ud' then v_prod.contenido_base end));
        end loop;
      end if;

      -- «ya estaba»: el juego de ese lugar es el mismo (productos, aprovechamiento, «revisado», conversión y las
      -- medidas con que se ligó) y no hay otro posterior
      select count(*) into v_n from public.inv_insumo_producto w
       where w.location_id = p_local and w.insumo_id = v_ins.id and w.vigente and coalesce(w.vigente_desde, '-infinity'::date) = v_slot;
      if v_n = jsonb_array_length(v_juego)
         and not exists (select 1 from public.inv_insumo_producto w
                          where w.location_id = p_local and w.insumo_id = v_ins.id and w.vigente
                            and coalesce(w.vigente_desde, '-infinity'::date) > v_slot)
         and not exists (select 1 from jsonb_array_elements(v_juego) j
                          where not exists (select 1 from public.inv_insumo_producto w
                                             where w.location_id = p_local and w.insumo_id = v_ins.id and w.vigente
                                               and coalesce(w.vigente_desde, '-infinity'::date) = v_slot
                                               and w.destino = v_dest
                                               and w.producto_id is not distinct from nullif(j->>'producto_id', '')::uuid
                                               and w.rendimiento = (j->>'rendimiento')::numeric
                                               and w.rendimiento_revisado = (j->>'revisado')::boolean
                                               and w.insumo_base = v_ins.unidad_base
                                               and w.producto_base is not distinct from j->>'base'
                                               and w.producto_contenido is not distinct from (j->>'contenido')::numeric
                                               and w.conversion is not distinct from (j->>'conversion')::numeric)) then
        v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'ya_estaba',
                     'avisos', to_jsonb((select coalesce(array_agg(distinct a order by a), '{}') from unnest(v_avisos) a))));
        continue;
      end if;

      with b as (
        update public.inv_insumo_producto w set vigente = false, baja_por = v_uid, baja_en = now(), baja_lote = p_lote
         where w.location_id = p_local and w.insumo_id = v_ins.id and w.vigente
           and coalesce(w.vigente_desde, '-infinity'::date) >= v_slot
        returning w.id)
      select coalesce(array_agg(id order by id), '{}') into v_ant from b;
      v_nuevos := '{}';
      for y in select value from jsonb_array_elements(v_juego) loop
        insert into public.inv_insumo_producto (location_id, insumo_id, destino, producto_id, rendimiento, rendimiento_revisado,
                                                conversion, conversion_origen, insumo_base, producto_base, producto_contenido,
                                                vigente_desde, sugerencia, pregunta_id, lote_id, creado_por)
        values (p_local, v_ins.id, v_dest, nullif(y->>'producto_id', '')::uuid, (y->>'rendimiento')::numeric,
                (y->>'revisado')::boolean, (y->>'conversion')::numeric, y->>'origen', v_ins.unidad_base, y->>'base',
                (y->>'contenido')::numeric, v_desde, v_sug, v_preg, p_lote, v_uid)
        returning id into v_id;
        v_nuevos := v_nuevos || v_id;
      end loop;
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object('resultado', 'ligado',
                   'nuevos', to_jsonb(v_nuevos), 'anteriores', to_jsonb(v_ant),
                   'avisos', to_jsonb((select coalesce(array_agg(distinct a order by a), '{}') from unnest(v_avisos) a))));
    exception when others then
      v_filas := v_filas || jsonb_build_array(v_fila || jsonb_build_object(
                   'resultado', 'rechazado',
                   'motivo', case when sqlstate = 'P0298' then sqlerrm else 'error' end,
                   'detalle', case when sqlstate = 'P0298' then null else left(sqlstate || ': ' || sqlerrm, 300) end));
    end;
  end loop;

  v_res := jsonb_build_object('lote', p_lote, 'tipo', 'ingredientes', 'filas', v_filas,
             'ligados', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' = 'ligado'),
             'ya_estaban', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' = 'ya_estaba'),
             'rechazados', (select count(*) from jsonb_array_elements(v_filas) f where f->>'resultado' = 'rechazado'),
             'falta_un_dato', (select count(*) from jsonb_array_elements(v_filas) f where f->'avisos' ? 'falta_conversion'),
             'repetido', false);
  update public.inv_receta_lotes set filas = v_filas, resultado = v_res where id = p_lote;
  return v_res;
end $$;

-- ── 5. Deshacer un lote de vínculos (lo llama inv_receta_lote_deshacer de la 292) ──────────────────────────────────
-- Por fila «ligado», de la última a la primera: si lo que el lote puso SIGUE vigente, lo que el lote dio de baja sigue de baja
-- POR ESTE LOTE y nadie tocó nada después, se da de baja lo nuevo y se repone lo anterior (las MISMAS filas: el estado vigente
-- queda exacto). Si no, esa fila no se toca, se cuenta en «cambiados_despues» y sale en «quedaron» con su motivo (RC-4):
--   · cambio_despues: otro vínculo vigente del mismo código o ingrediente con esa fecha o una posterior (lo puso otro lote:
--     sacar este lo haría valer también antes), o lo de este lote ya no es lo vigente.
--   · ficha_en_uso: la ficha que creó el lote tiene otra versión (publicada o en borrador) o una revisión del jefe, u otro
--     código apunta a ella, u otro «tal cual» usa el ingrediente que el lote ligó.
--   · anterior_inactivo: volvería a valer un producto o una ficha que hoy está inactiva.
-- Lo que creó «se vende tal cual» o «pedir la ficha»: la versión se retira (deshacer), el vínculo del ingrediente se da de baja
-- y la ficha queda inactiva.
create function public._inv_vinculos_lote_deshacer(p_lote uuid, p_uid uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  l public.inv_receta_lotes; f jsonb; v_ok int := 0; v_quedan jsonb := '[]'; v_nuevos uuid[]; v_ant uuid[]; v_c jsonb; v_rec uuid;
  v_ver uuid; v_vin uuid; v_mot text; v_slot date; v_cod text; v_ins uuid;
begin
  select * into l from public.inv_receta_lotes where id = p_lote;
  -- los mismos candados que al ligar y en el mismo orden: códigos → ingredientes → productos → fichas
  perform public._inv_vinculo_candados(l.location_id,
    case when l.tipo = 'venta' then array(select e->>'codigo' from jsonb_array_elements(l.filas) e where e->>'resultado' = 'ligado') else '{}' end,
    array(select (case when l.tipo = 'venta' then e->'creados'->>'insumo_usado' else e->>'insumo' end)::uuid
            from jsonb_array_elements(l.filas) e where e->>'resultado' = 'ligado'));
  perform 1 from public.inv_productos p
    where p.id in (select w.producto_id from public.inv_insumo_producto w
                    where w.location_id = l.location_id
                      and w.insumo_id in (select (case when l.tipo = 'venta' then e->'creados'->>'insumo_usado' else e->>'insumo' end)::uuid
                                            from jsonb_array_elements(l.filas) e where e->>'resultado' = 'ligado'))
    order by p.id for share;
  if l.tipo = 'venta' then
    perform 1 from public.inv_recetas r
      where r.id in (select (e->'creados'->>'receta')::uuid from jsonb_array_elements(l.filas) e where e->>'resultado' = 'ligado')
      order by r.id for update;
  end if;

  for f in select value from jsonb_array_elements(l.filas) with ordinality e(value, n) order by n desc loop
    continue when f->>'resultado' is distinct from 'ligado';
    v_ant := coalesce((select array_agg(a::uuid) from jsonb_array_elements_text(coalesce(f->'anteriores', '[]')) a), '{}');
    v_c := f->'creados'; v_mot := null;
    if l.tipo = 'venta' then
      v_nuevos := array[(f->>'nuevo')::uuid];
      v_rec := (v_c->>'receta')::uuid; v_ver := (v_c->>'version')::uuid; v_vin := (v_c->>'vinculo_insumo')::uuid;
      select p.pos_codigo, coalesce(p.vigente_desde, '-infinity'::date) into v_cod, v_slot from public.inv_receta_pos p where p.id = v_nuevos[1];
      if exists (select 1 from public.inv_receta_pos p where p.id = any (v_nuevos) and not p.vigente)
         or exists (select 1 from public.inv_receta_pos p where p.id = any (v_ant) and (p.vigente or p.baja_lote is distinct from p_lote))
         or exists (select 1 from public.inv_receta_pos p
                     where p.location_id = l.location_id and p.pos_codigo = v_cod and p.vigente and p.id <> all (v_nuevos)
                       and coalesce(p.vigente_desde, '-infinity'::date) >= v_slot)
         or (v_vin is not null
             and (exists (select 1 from public.inv_insumo_producto w where w.id = v_vin and not w.vigente)
                  or exists (select 1 from public.inv_insumo_producto w
                              where w.location_id = l.location_id and w.insumo_id = (v_c->>'insumo_usado')::uuid and w.vigente and w.id <> v_vin)))
         or (v_ver is not null and exists (select 1 from public.inv_receta_retiros t where t.version_id = v_ver and t.anulado_en is null)) then
        v_mot := 'cambio_despues';
      elsif v_rec is not null
            and (exists (select 1 from public.inv_receta_versiones w where w.receta_id = v_rec and w.id is distinct from v_ver)
                 or exists (select 1 from public.inv_receta_propuestas pp where pp.receta_id = v_rec and pp.estado <> 'descartada')
                 or exists (select 1 from public.inv_receta_pos p where p.receta_id = v_rec and p.vigente and p.id <> all (v_nuevos))
                 or (v_vin is not null
                     and exists (select 1 from public.inv_receta_pos p join public.inv_receta_versiones w on w.receta_id = p.receta_id
                                   join public.inv_receta_lineas ln on ln.version_id = w.id
                                  where p.location_id = l.location_id and p.vigente and p.sugerencia = 'tal_cual' and p.lote_id <> p_lote
                                    and ln.insumo_id = (v_c->>'insumo_usado')::uuid))) then
        v_mot := 'ficha_en_uso';
      elsif exists (select 1 from public.inv_receta_pos p join public.inv_recetas r on r.id = p.receta_id
                     where not r.activa
                       and (p.id = any (v_ant)
                            or (p.location_id = l.location_id and p.pos_codigo = v_cod and p.vigente
                                and coalesce(p.vigente_desde, '-infinity'::date) = (
                                      select max(coalesce(q.vigente_desde, '-infinity'::date)) from public.inv_receta_pos q
                                       where q.location_id = l.location_id and q.pos_codigo = v_cod and q.vigente
                                         and coalesce(q.vigente_desde, '-infinity'::date) < v_slot)))) then
        v_mot := 'anterior_inactivo';
      end if;
      if v_mot is null then
        begin
          update public.inv_receta_pos set vigente = false, baja_por = p_uid, baja_en = now(), baja_lote = p_lote
           where id = any (v_nuevos) and vigente;
          update public.inv_receta_pos set vigente = true, baja_por = null, baja_en = null, baja_lote = null
           where id = any (v_ant) and not vigente;
          if v_vin is not null then
            update public.inv_insumo_producto set vigente = false, baja_por = p_uid, baja_en = now(), baja_lote = p_lote
             where id = v_vin and vigente;
          end if;
          if v_ver is not null then
            insert into public.inv_receta_retiros (version_id, motivo, lote_id, hecho_por) values (v_ver, 'deshacer', p_lote, p_uid);
          end if;
          if v_rec is not null then
            update public.inv_recetas set activa = false, actualizado_en = now() where id = v_rec and activa;
          end if;
        exception when unique_violation then
          v_mot := 'cambio_despues';
        end;
      end if;
    else
      v_nuevos := coalesce((select array_agg(a::uuid) from jsonb_array_elements_text(coalesce(f->'nuevos', '[]')) a), '{}');
      select w.insumo_id, coalesce(w.vigente_desde, '-infinity'::date) into v_ins, v_slot from public.inv_insumo_producto w where w.id = v_nuevos[1];
      if exists (select 1 from public.inv_insumo_producto w where w.id = any (v_nuevos) and not w.vigente)
         or exists (select 1 from public.inv_insumo_producto w where w.id = any (v_ant) and (w.vigente or w.baja_lote is distinct from p_lote))
         or exists (select 1 from public.inv_insumo_producto w
                     where w.location_id = l.location_id and w.insumo_id = v_ins and w.vigente and w.id <> all (v_nuevos)
                       and coalesce(w.vigente_desde, '-infinity'::date) >= v_slot) then
        v_mot := 'cambio_despues';
      elsif exists (select 1 from public.inv_insumo_producto w join public.inv_productos p on p.id = w.producto_id
                     where not p.activo
                       and (w.id = any (v_ant)
                            or (w.location_id = l.location_id and w.insumo_id = v_ins and w.vigente
                                and coalesce(w.vigente_desde, '-infinity'::date) = (
                                      select max(coalesce(q.vigente_desde, '-infinity'::date)) from public.inv_insumo_producto q
                                       where q.location_id = l.location_id and q.insumo_id = v_ins and q.vigente
                                         and coalesce(q.vigente_desde, '-infinity'::date) < v_slot)))) then
        v_mot := 'anterior_inactivo';
      end if;
      if v_mot is null then
        begin
          update public.inv_insumo_producto set vigente = false, baja_por = p_uid, baja_en = now(), baja_lote = p_lote
           where id = any (v_nuevos) and vigente;
          update public.inv_insumo_producto set vigente = true, baja_por = null, baja_en = null, baja_lote = null
           where id = any (v_ant) and not vigente;
        exception when unique_violation then
          v_mot := 'cambio_despues';
        end;
      end if;
    end if;
    if v_mot is null then
      v_ok := v_ok + 1;
    else
      v_quedan := v_quedan || jsonb_build_array(jsonb_build_object('i', f->'i', 'motivo', v_mot));
    end if;
  end loop;
  return jsonb_build_object('lote', p_lote, 'tipo', l.tipo, 'deshechos', v_ok, 'cambiados_despues', jsonb_array_length(v_quedan),
                            'quedaron', v_quedan, 'ya_deshecho', false);
end $$;

-- ── 6. Preguntas de gerencia al jefe (N8) ──────────────────────────────────────────────────────────────────────────
-- Gerencia pregunta. Idempotente por id; si ya hay una pendiente igual, no se crea otra («ya_preguntado»). La pregunta
-- de conversión tiene que calzar con las medidas: peso de 1 litro (g ↔ ml), peso de 1 unidad (g ↔ ud), ml de 1 unidad
-- (ml ↔ ud).
create function public.inv_insumo_pregunta_crear(p_id uuid, p_local text, p_area text, p_insumo uuid, p_tipo text,
                                                 p_producto uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_prev public.inv_insumo_preguntas; v_ins text; v_prod public.inv_productos; v_par text;
begin
  perform public._inv_vinculos_rol(p_local);
  if p_id is null then raise exception 'falta el id de la pregunta' using errcode = '22023'; end if;
  if p_area is null or p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_tipo is null or p_tipo not in ('con_que_producto', 'peso_litro', 'peso_unidad', 'ml_unidad') then
    raise exception 'tipo de pregunta desconocido' using errcode = '22023';
  end if;
  select * into v_prev from public.inv_insumo_preguntas where id = p_id;
  if found then
    if v_prev.location_id <> p_local or v_prev.insumo_id <> p_insumo or v_prev.tipo <> p_tipo
       or v_prev.producto_id is distinct from p_producto or v_prev.area <> p_area then
      raise exception 'id de la pregunta repetido' using errcode = '22023';
    end if;
    return jsonb_build_object('ok', true, 'id', p_id, 'estado', v_prev.estado, 'repetida', true);
  end if;
  select i.unidad_base into v_ins from public.inv_receta_insumos i where i.id = p_insumo and i.activo;
  if v_ins is null then raise exception 'ese ingrediente no está en el glosario' using errcode = '22023'; end if;
  if p_tipo = 'con_que_producto' then
    if p_producto is not null then raise exception '«¿con qué lo hacen?» no lleva producto' using errcode = '22023'; end if;
  else
    select * into v_prod from public.inv_productos p where p.id = p_producto and p.location_id = p_local;
    if not found then raise exception 'ese producto no es de este local' using errcode = '22023'; end if;
    v_par := least(v_ins, coalesce(v_prod.unidad_base, '?')) || '-' || greatest(v_ins, coalesce(v_prod.unidad_base, '?'));
    if (p_tipo = 'peso_litro' and v_par <> 'g-ml') or (p_tipo = 'peso_unidad' and v_par <> 'g-ud')
       or (p_tipo = 'ml_unidad' and v_par <> 'ml-ud') then
      raise exception 'esa pregunta no calza con las medidas del ingrediente y del producto' using errcode = '22023';
    end if;
  end if;
  select * into v_prev from public.inv_insumo_preguntas q
   where q.location_id = p_local and q.insumo_id = p_insumo and q.tipo = p_tipo
     and q.producto_id is not distinct from p_producto and q.estado = 'pendiente';
  if found then return jsonb_build_object('ok', false, 'motivo', 'ya_preguntado', 'id', v_prev.id); end if;
  insert into public.inv_insumo_preguntas (id, location_id, area, insumo_id, tipo, producto_id, preguntado_por)
  values (p_id, p_local, p_area, p_insumo, p_tipo, p_producto, auth.uid());
  return jsonb_build_object('ok', true, 'id', p_id, 'estado', 'pendiente', 'repetida', false);
end $$;

create function public.inv_insumo_pregunta_anular(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare q public.inv_insumo_preguntas;
begin
  select * into q from public.inv_insumo_preguntas where id = p_id for update;
  if not found then raise exception 'No existe esa pregunta' using errcode = '22023'; end if;
  perform public._inv_vinculos_rol(q.location_id);
  if q.estado = 'anulada' then return jsonb_build_object('ok', true, 'id', q.id, 'repetida', true); end if;
  if q.estado <> 'pendiente' then return jsonb_build_object('ok', false, 'motivo', 'ya_respondida', 'id', q.id); end if;
  update public.inv_insumo_preguntas set estado = 'anulada', anulado_por = auth.uid(), anulado_en = now() where id = q.id;
  return jsonb_build_object('ok', true, 'id', q.id, 'repetida', false);
end $$;

-- Productos que el área cuenta en ese local (los nombres que el jefe ya ve al contar). Sin precio ni proveedor.
create function public._inv_productos_del_area(p_local text, p_area text)
returns table (id uuid, nombre text, unidad text) language sql stable security definer set search_path = public, pg_temp as $$
  select distinct p.id, p.nombre, p.unidad
    from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
    join public.inv_productos p on p.id = pl.producto_id
   where pl.activo and lg.baja_en is null and lg.location_id = p_local and lg.area = p_area and p.location_id = p_local and p.activo
$$;

-- El jefe ve las preguntas pendientes de su área. Lista blanca: nombres de ingredientes y de productos (el de la
-- pregunta y los que su área cuenta). Nunca costo, precio, proveedor ni stock (RC-7). Sin jefe válido por aparato:
-- solo la lista de jefes del área.
create function public.inv_insumo_preguntas_jefe(p_credencial text, p_area text, p_empleado uuid default null,
                                                 p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; d public.inv_dispositivos; v_local text; v_jefes jsonb;
begin
  if p_credencial is not null then
    d := public._inv_aparato(p_credencial);
    if p_area is null or not (p_area = any (d.areas)) then
      raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
    end if;
    v_local := d.location_id;
    v_jefes := coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.nombre) order by e.nombre, e.id)
                           from public._inv_conteo_empleados(v_local) e
                          where exists (select 1 from public.inv_jefes_area x join public.employees y on y.id = x.employee_id
                                         where x.vigente and x.location_id = v_local and x.area = p_area
                                           and x.employee_id = e.id and y.is_active)), '[]'::jsonb);
    if p_empleado is null or not exists (
         select 1 from public.inv_jefes_area x join public.employees y on y.id = x.employee_id
          where x.vigente and x.location_id = v_local and x.area = p_area and x.employee_id = p_empleado and y.is_active) then
      return jsonb_build_object('local', v_local, 'area', p_area, 'jefes', v_jefes, 'preguntas', null);
    end if;
  end if;
  select * into j from public._recetario_jefe(p_credencial, p_area, p_empleado, p_local);
  return jsonb_build_object(
    'local', j.location_id, 'area', p_area,
    'preguntas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', q.id, 'tipo', q.tipo,
        'ingrediente', jsonb_build_object('id', i.id, 'nombre', i.nombre, 'unidad_base', i.unidad_base),
        'producto', case when q.producto_id is not null then jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad) end,
        'preguntado_en', q.preguntado_en) order by q.preguntado_en, q.id)
      from public.inv_insumo_preguntas q join public.inv_receta_insumos i on i.id = q.insumo_id
      left join public.inv_productos p on p.id = q.producto_id
     where q.location_id = j.location_id and q.area = p_area and q.estado = 'pendiente'), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'nombre', a.nombre, 'unidad', a.unidad)
                                            order by lower(a.nombre), a.id)
                             from public._inv_productos_del_area(j.location_id, p_area) a), '[]'::jsonb));
end $$;

-- El jefe contesta. La respuesta NO liga nada (RC-3): queda en la pregunta y vuelve a gerencia como sugerencia.
-- «¿Con qué lo hacen?»: productos que su área cuenta (1 a 10). Conversión: un número mayor que cero. «No sé»: vale.
create function public.inv_insumo_pregunta_responder(p_credencial text, p_area text, p_empleado uuid, p_id uuid,
                                                     p_productos uuid[] default null, p_numero numeric default null,
                                                     p_no_se boolean default false, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; q public.inv_insumo_preguntas; v_resp jsonb;
begin
  select * into j from public._recetario_jefe(p_credencial, p_area, p_empleado, p_local);
  select * into q from public.inv_insumo_preguntas where id = p_id for update;
  if not found or q.location_id <> j.location_id or q.area <> p_area then
    raise exception 'esa pregunta no es de este local y área' using errcode = '22023';
  end if;
  if coalesce(p_no_se, false) then
    v_resp := jsonb_build_object('no_se', true);
  elsif q.tipo = 'con_que_producto' then
    if p_productos is null or cardinality(p_productos) not between 1 and 10
       or exists (select 1 from unnest(p_productos) u where u is null or not exists (
                    select 1 from public._inv_productos_del_area(j.location_id, p_area) a where a.id = u)) then
      raise exception 'elegí entre los productos que cuenta tu área' using errcode = '22023';
    end if;
    v_resp := jsonb_build_object('productos', (select to_jsonb(array_agg(distinct u order by u)) from unnest(p_productos) u));
  else
    if p_numero is null or p_numero <= 0 or p_numero > 100000 then
      raise exception 'escribí un número mayor que cero' using errcode = '22023';
    end if;
    v_resp := jsonb_build_object('numero', trim_scale(p_numero));
  end if;
  if q.estado = 'respondida' then
    return jsonb_build_object('ok', q.respuesta = v_resp, 'id', q.id, 'repetida', q.respuesta = v_resp,
                              'motivo', case when q.respuesta <> v_resp then 'ya_respondida' end);
  end if;
  if q.estado = 'anulada' then return jsonb_build_object('ok', false, 'motivo', 'anulada', 'id', q.id); end if;
  update public.inv_insumo_preguntas set estado = 'respondida', respuesta = v_resp, respondido_empleado = j.empleado_id,
         respondido_aparato = j.aparato_id, respondido_perfil = j.perfil_id, respondido_en = now()
   where id = q.id;
  return jsonb_build_object('ok', true, 'id', q.id, 'repetida', false);
end $$;

-- Gerencia lee las preguntas (con la respuesta y quién la dio): de acá salen las sugerencias «lo dijo …» del PR 8.
create function public.inv_insumo_preguntas(p_local text, p_estado text default 'todas')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public._inv_vinculos_rol(p_local);
  if p_estado is null or p_estado not in ('pendiente', 'respondida', 'anulada', 'todas') then
    raise exception 'estado desconocido' using errcode = '22023';
  end if;
  return jsonb_build_object('local', p_local, 'preguntas', coalesce((select jsonb_agg(jsonb_build_object(
      'id', q.id, 'area', q.area, 'tipo', q.tipo, 'estado', q.estado,
      'ingrediente', jsonb_build_object('id', i.id, 'nombre', i.nombre, 'unidad_base', i.unidad_base),
      'producto', case when q.producto_id is not null then jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad_base', p.unidad_base) end,
      'respuesta', q.respuesta,
      'productos_respuesta', case when q.respuesta ? 'productos' then (select jsonb_agg(jsonb_build_object('id', r.id, 'nombre', r.nombre) order by r.nombre)
                                                                          from public.inv_productos r
                                                                         where r.id::text in (select jsonb_array_elements_text(q.respuesta->'productos'))) end,
      'respondio', (select e.nombre from public._inv_conteo_empleados(p_local) e where e.id = q.respondido_empleado),
      'aparato', (select dd.nombre from public.inv_dispositivos dd where dd.id = q.respondido_aparato),
      'preguntado_en', q.preguntado_en, 'respondido_en', q.respondido_en) order by q.preguntado_en desc, q.id)
    from public.inv_insumo_preguntas q join public.inv_receta_insumos i on i.id = q.insumo_id
    left join public.inv_productos p on p.id = q.producto_id
   where q.location_id = p_local and (p_estado = 'todas' or q.estado = p_estado)), '[]'::jsonb));
end $$;

-- ── 7. Lo ligado hoy y los últimos lotes (gerencia; sin plata) ─────────────────────────────────────────────────────
create function public.inv_vinculos(p_local text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public._inv_vinculos_rol(p_local);
  return jsonb_build_object(
    'local', p_local, 'hoy', public._recetario_hoy(),
    'codigos', coalesce((select jsonb_agg(jsonb_build_object(
        'id', v.id, 'codigo', v.pos_codigo, 'destino', v.destino, 'receta_id', v.receta_id, 'receta', r.nombre,
        'receta_tipo', r.tipo, 'porciones', trim_scale(v.porciones), 'desde', v.vigente_desde,
        'nombre_pos', v.nombre_pos, 'nombre_pos_hoy', pp.nombre,
        'cambio_de_nombre', lower(btrim(coalesce(pp.nombre, ''))) <> lower(btrim(coalesce(v.nombre_pos, ''))),
        'sugerencia', v.sugerencia, 'similitud', v.similitud, 'lote', v.lote_id, 'en', v.creado_en)
        order by v.pos_codigo, v.vigente_desde nulls first)
      from public.inv_receta_pos v left join public.inv_recetas r on r.id = v.receta_id
      left join public.pos_productos pp on pp.local = v.location_id and pp.codigo = v.pos_codigo
     where v.location_id = p_local and v.vigente), '[]'::jsonb),
    'ingredientes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', w.id, 'insumo_id', w.insumo_id, 'insumo', i.nombre, 'insumo_base', i.unidad_base, 'destino', w.destino,
        'producto_id', w.producto_id, 'producto', p.nombre, 'producto_base', p.unidad_base,
        'contenido', trim_scale(p.contenido_base), 'rendimiento', trim_scale(w.rendimiento),
        'rendimiento_revisado', w.rendimiento_revisado, 'conversion', trim_scale(w.conversion),
        'conversion_origen', w.conversion_origen,
        'falta_un_dato', w.destino = 'producto'
                         and public._inv_vinculo_factor(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.rendimiento,
                                                        w.insumo_base, w.producto_base, w.producto_contenido) is null,
        'cambio_de_medida', w.destino = 'producto'
                            and public._inv_vinculo_cambio_medida(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion,
                                                                  w.insumo_base, w.producto_base, w.producto_contenido),
        'da', trim_scale(round(public._inv_vinculo_factor(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.rendimiento,
                                                        w.insumo_base, w.producto_base, w.producto_contenido), 6)),
        'desde', w.vigente_desde, 'sugerencia', w.sugerencia, 'lote', w.lote_id, 'en', w.creado_en)
        order by lower(i.nombre), w.insumo_id, w.vigente_desde nulls first, lower(p.nombre))
      from public.inv_insumo_producto w join public.inv_receta_insumos i on i.id = w.insumo_id
      left join public.inv_productos p on p.id = w.producto_id
     where w.location_id = p_local and w.vigente), '[]'::jsonb),
    'lotes', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'tipo', l.tipo, 'hecho_en', l.hecho_en,
                                                           'yo', l.hecho_por = auth.uid(),
                                                           'ligados', (l.resultado->>'ligados')::int) order by l.hecho_en desc)
                         from public.inv_receta_lotes l
                        where l.location_id = p_local and l.tipo in ('venta', 'ingredientes') and l.deshecho_en is null
                          and l.hecho_en > now() - interval '30 days'), '[]'::jsonb));
end $$;

-- ── 8. Salud de recetas (§2.3, la métrica de §1.1 con sus escalones) ───────────────────────────────────────────────
-- Venta: facturas cerradas del local, día de Costa Rica, los p_dias días completos antes de hoy; neta como la 198 (sin
-- las familias 6, 17 y 20; céntimos redondeados por línea). Solo fracciones de la venta y conteos (sin colones).
--   E1 con decisión: el código tiene vínculo que vale hoy (ficha o «no gasta producto»).
--   E2 con ficha publicada: «no gasta producto», o su ficha tiene una versión que vale hoy (_recetario_vigente).
--   E3 costo confiable (la métrica): E2 y su ficha, abierta hasta ingredientes (tope 4 niveles), sin nada que falte:
--      cada preparación publicada con rinde en la medida de la línea; cada ingrediente con su juego de productos
--      vigente; cada producto activo, con contenido, con compra vigente o costo manual, y con la conversión si las
--      medidas difieren, y con las medidas con que se ligó («cambio_de_medida» si no) («no se compra» = costo cero por decisión). «A gusto», «pizca» y «dash» no costean ni frenan.
--   E4 sale de «Consumo» (inv_consumo_real): acá va null.
create function public.inv_recetas_salud(p_local text, p_dias integer default 30)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_hoy date := public._recetario_hoy(); v_res jsonb;
begin
  perform public._inv_vinculos_rol(p_local);
  if p_dias is null or p_dias not between 7 and 90 then
    raise exception 'el período va de 7 a 90 días' using errcode = '22023';
  end if;
  with recursive
  t as materialized (
    select tk.id from public.pos_ndf_tickets tk
     where tk.local = p_local and tk.estado = 'C'
       and tk.fecha_registra >= ((v_hoy - p_dias)::timestamp at time zone 'America/Costa_Rica')
       and tk.fecha_registra <  (v_hoy::timestamp at time zone 'America/Costa_Rica')),
  v as materialized (
    select btrim(ln.codigo_producto) as codigo,
           sum(floor(coalesce(ln.monto, 0) * 100 + 0.5)) as cts, sum(floor(coalesce(ln.cantidad, 0) + 0.5)) as uds
      from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
     where (ln.familia is null or ln.familia not in (6, 17, 20)) and nullif(btrim(ln.codigo_producto), '') is not null
     group by 1),
  tot as (select coalesce(sum(cts) filter (where cts > 0), 0) as cts from v),
  lk as materialized (       -- el vínculo que vale hoy (la misma regla que _inv_receta_pos_vigente)
    select distinct on (p.pos_codigo) p.pos_codigo, p.destino, p.receta_id, p.nombre_pos
      from public.inv_receta_pos p
     where p.location_id = p_local and p.vigente
     order by p.pos_codigo, (coalesce(p.vigente_desde, '-infinity'::date) <= v_hoy) desc,
              case when coalesce(p.vigente_desde, '-infinity'::date) <= v_hoy then p.vigente_desde end desc nulls last,
              p.vigente_desde asc nulls first),
  cod as materialized (
    select v.codigo, v.uds, case when tot.cts > 0 then greatest(v.cts, 0)::numeric / tot.cts else 0 end as pct,
           lk.destino, lk.receta_id, lk.nombre_pos, pp.nombre as nombre_hoy
      from v cross join tot left join lk on lk.pos_codigo = v.codigo
      left join public.pos_productos pp on pp.local = p_local and pp.codigo = v.codigo
     where v.cts > 0 or v.uds > 0),
  arbol (raiz, receta_id, ver, nivel, camino) as (
    select r.receta_id, r.receta_id, public._recetario_vigente(r.receta_id, p_local, v_hoy), 0, array[r.receta_id]
      from (select distinct receta_id from cod where destino = 'receta') r
    union all
    select a.raiz, l.subreceta_id, public._recetario_vigente(l.subreceta_id, p_local, v_hoy), a.nivel + 1, a.camino || l.subreceta_id
      from arbol a join public.inv_receta_lineas l on l.version_id = a.ver
     where l.subreceta_id is not null and a.nivel < 4 and not (l.subreceta_id = any (a.camino))),
  nodos as materialized (select distinct receta_id, ver from arbol),
  rn as materialized (select distinct raiz, receta_id from arbol),
  lin as materialized (
    select n.receta_id, l.insumo_id, l.subreceta_id, (select u.base from public._recetario_unidad(l.unidad) u) as base
      from nodos n join public.inv_receta_lineas l on l.version_id = n.ver),
  n4 as materialized (
    select w.insumo_id, w.destino, w.producto_id, w.rendimiento, w.rendimiento_revisado, w.conversion, i.unidad_base as ins_base,
           w.insumo_base, w.producto_base, w.producto_contenido
      from (select distinct insumo_id from lin where insumo_id is not null and base is not null) q
      join public.inv_receta_insumos i on i.id = q.insumo_id
      cross join lateral public._inv_insumo_vinculos(p_local, q.insumo_id, v_hoy) w),
  pr as materialized (
    select p.id, p.unidad_base, p.contenido_base, p.activo,
           (p.costo_manual is not null or exists (select 1 from public.inv_movimientos m where m.producto_id = p.id
                                                   and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= v_hoy)) as tiene_costo
      from public.inv_productos p where p.id in (select producto_id from n4 where producto_id is not null)),
  prob as materialized (     -- lo que falta, por nodo de la ficha: (nodo, tipo, clave)
    select n.receta_id as nodo, 'sin_publicar'::text as tipo, n.receta_id::text as clave from nodos n where n.ver is null
    union all
    select lin.receta_id, 'preparacion_sin_rinde', lin.subreceta_id::text
      from lin join nodos s on s.receta_id = lin.subreceta_id join public.inv_receta_versiones sv on sv.id = s.ver
     where lin.subreceta_id is not null and lin.base is not null
       and (sv.rinde_cantidad is null or (select u.base from public._recetario_unidad(sv.rinde_unidad) u) is distinct from lin.base)
    union all
    select lin.receta_id, 'ingrediente_sin_producto', lin.insumo_id::text
      from lin where lin.insumo_id is not null and lin.base is not null
       and not exists (select 1 from n4 where n4.insumo_id = lin.insumo_id)
    union all
    select lin.receta_id, k.tipo, k.clave
      from lin join n4 on n4.insumo_id = lin.insumo_id and n4.destino = 'producto' join pr on pr.id = n4.producto_id
      cross join lateral (select case
             when pr.unidad_base is null or pr.contenido_base is null then 'producto_sin_contenido'
             when not pr.activo then 'producto_inactivo'
             when public._inv_vinculo_cambio_medida(n4.ins_base, pr.unidad_base, pr.contenido_base, n4.conversion,
                                                    n4.insumo_base, n4.producto_base, n4.producto_contenido) then 'cambio_de_medida'
             when public._inv_vinculo_factor(n4.ins_base, pr.unidad_base, pr.contenido_base, n4.conversion, n4.rendimiento,
                                             n4.insumo_base, n4.producto_base, n4.producto_contenido) is null then 'falta_conversion'
             when not pr.tiene_costo then 'producto_sin_costo' end as tipo,
           case when pr.unidad_base is not null and pr.contenido_base is not null and pr.activo
                     and public._inv_vinculo_factor(n4.ins_base, pr.unidad_base, pr.contenido_base, n4.conversion, n4.rendimiento,
                                             n4.insumo_base, n4.producto_base, n4.producto_contenido) is null
                then n4.insumo_id || ':' || n4.producto_id else n4.producto_id::text end as clave) k
     where lin.base is not null and k.tipo is not null),
  ap as materialized (select distinct rn.raiz, prob.tipo, prob.clave from rn join prob on prob.nodo = rn.receta_id),
  c2 as materialized (
    select cod.*, cod.destino is not null as e1,
           (cod.destino = 'no_gasta' or (cod.destino = 'receta' and exists (
              select 1 from arbol a where a.raiz = cod.receta_id and a.nivel = 0 and a.ver is not null))) as e2
      from cod),
  c3 as materialized (
    select c2.*, c2.e2 and (c2.destino = 'no_gasta' or not exists (select 1 from ap where ap.raiz = c2.receta_id)) as e3 from c2),
  grp as materialized (      -- por cada cosa que falta: cuánta venta frena y cuántos códigos
    select ap.tipo, ap.clave, sum(c3.pct) as frena, count(*) as codigos
      from ap join c3 on c3.destino = 'receta' and c3.receta_id = ap.raiz group by 1, 2),
  enviadas as (select distinct p.receta_id from public.inv_receta_propuestas p where p.location_id = p_local and p.estado = 'enviada'),
  uso_ins as (select distinct rn.raiz, lin.insumo_id from rn join lin on lin.receta_id = rn.receta_id where lin.insumo_id is not null),
  frena_ins as (select u.insumo_id, sum(c3.pct) as pct from uso_ins u join c3 on c3.destino = 'receta' and c3.receta_id = u.raiz group by 1),
  sin_rev as (select n4.insumo_id, coalesce(f.pct, 0) as pct from (select distinct insumo_id from n4
                where destino = 'producto' and not rendimiento_revisado) n4 left join frena_ins f on f.insumo_id = n4.insumo_id)
  select jsonb_build_object(
    'local', p_local, 'hoy', v_hoy, 'dias', p_dias, 'desde', v_hoy - p_dias, 'hasta', v_hoy - 1,
    'codigos_vendidos', (select count(*) from c3),
    'metrica', jsonb_build_object(
       'con_decision', round(coalesce((select sum(pct) from c3 where e1), 0), 4),
       'con_ficha_publicada', round(coalesce((select sum(pct) from c3 where e2), 0), 4),
       'con_costo_confiable', round(coalesce((select sum(pct) from c3 where e3), 0), 4),
       'consumo_cubierto', null, 'consumo_cubierto_motivo', 'sale de «Consumo» (inv_consumo_real)',
       'meta', 0.8),
    'grupos', jsonb_build_object(
       'sin_decidir', jsonb_build_object('codigos', (select count(*) from c3 where not e1),
          'frena', round(coalesce((select sum(pct) from c3 where not e1), 0), 4),
          'items', coalesce((select jsonb_agg(jsonb_build_object('codigo', x.codigo, 'nombre', x.nombre_hoy, 'pct', round(x.pct, 4), 'vendidos', x.uds))
                               from (select * from c3 where not e1 order by pct desc, codigo limit 100) x), '[]'::jsonb)),
       'ingredientes_sin_producto', jsonb_build_object(
          'cuantos', (select count(*) from grp where tipo = 'ingrediente_sin_producto'),
          'frena', round(coalesce((select sum(c3.pct) from c3 where exists (select 1 from ap where ap.raiz = c3.receta_id and ap.tipo = 'ingrediente_sin_producto')), 0), 4),
          'items', coalesce((select jsonb_agg(jsonb_build_object('insumo_id', i.id, 'nombre', i.nombre, 'unidad_base', i.unidad_base,
                                                                 'frena', round(x.frena, 4), 'codigos', x.codigos) order by x.frena desc, i.nombre)
                               from (select * from grp where tipo = 'ingrediente_sin_producto' order by frena desc limit 100) x
                               join public.inv_receta_insumos i on i.id::text = x.clave), '[]'::jsonb)),
       'fichas_con_el_jefe', jsonb_build_object(
          'cuantas', (select count(*) from grp where tipo = 'sin_publicar' and clave::uuid not in (select receta_id from enviadas)),
          'frena', round(coalesce((select sum(c3.pct) from c3 where exists (select 1 from ap where ap.raiz = c3.receta_id and ap.tipo = 'sin_publicar'
                                     and ap.clave::uuid not in (select receta_id from enviadas))), 0), 4),
          'items', coalesce((select jsonb_agg(jsonb_build_object('receta_id', r.id, 'nombre', r.nombre, 'area', r.area, 'tipo', r.tipo,
                                                                 'frena', round(x.frena, 4)) order by x.frena desc, r.nombre)
                               from (select * from grp where tipo = 'sin_publicar' and clave::uuid not in (select receta_id from enviadas)
                                      order by frena desc limit 100) x join public.inv_recetas r on r.id::text = x.clave), '[]'::jsonb)),
       'fichas_para_publicar', jsonb_build_object(
          'cuantas', (select count(*) from enviadas),
          'frena', round(coalesce((select sum(c3.pct) from c3 where exists (select 1 from ap where ap.raiz = c3.receta_id and ap.tipo = 'sin_publicar'
                                     and ap.clave::uuid in (select receta_id from enviadas))), 0), 4)),
       'datos_que_faltan', jsonb_build_object(
          'cuantos', (select count(*) from grp where tipo in ('producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', 'preparacion_sin_rinde')),
          'frena', round(coalesce((select sum(c3.pct) from c3 where exists (select 1 from ap where ap.raiz = c3.receta_id
                                     and ap.tipo in ('producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', 'preparacion_sin_rinde'))), 0), 4),
          'items', coalesce((select jsonb_agg(jsonb_build_object('tipo', x.tipo, 'clave', x.clave,
                                 'producto_id', case when x.tipo in ('falta_conversion', 'cambio_de_medida') then split_part(x.clave, ':', 2)
                                                     when x.tipo <> 'preparacion_sin_rinde' then x.clave end,
                                 'insumo_id', case when x.tipo in ('falta_conversion', 'cambio_de_medida') then split_part(x.clave, ':', 1) end,
                                 'receta_id', case when x.tipo = 'preparacion_sin_rinde' then x.clave end,
                                 'nombre', coalesce((select r.nombre from public.inv_recetas r where x.tipo = 'preparacion_sin_rinde' and r.id::text = x.clave),
                                                    (select p.nombre from public.inv_productos p where x.tipo <> 'preparacion_sin_rinde'
                                                        and p.id::text = case when x.tipo in ('falta_conversion', 'cambio_de_medida') then split_part(x.clave, ':', 2) else x.clave end)),
                                 'insumo', (select i.nombre from public.inv_receta_insumos i where x.tipo in ('falta_conversion', 'cambio_de_medida') and i.id::text = split_part(x.clave, ':', 1)),
                                 'frena', round(x.frena, 4)) order by x.frena desc, x.tipo, x.clave)
                               from (select * from grp where tipo in ('producto_sin_contenido', 'producto_inactivo', 'falta_conversion', 'cambio_de_medida', 'producto_sin_costo', 'preparacion_sin_rinde')
                                      order by frena desc limit 100) x), '[]'::jsonb)),
       'aprovechamiento_sin_revisar', jsonb_build_object(
          'cuantos', (select count(*) from sin_rev),
          'items', coalesce((select jsonb_agg(jsonb_build_object('insumo_id', i.id, 'nombre', i.nombre, 'pct_venta', round(x.pct, 4)) order by x.pct desc, i.nombre)
                               from (select * from sin_rev order by pct desc, insumo_id limit 12) x
                               join public.inv_receta_insumos i on i.id = x.insumo_id), '[]'::jsonb)),
       'preguntas_al_jefe', (select jsonb_build_object('pendientes', count(*) filter (where q.estado = 'pendiente'),
                                                       'respondidas_sin_usar', count(*) filter (where q.estado = 'respondida'
                                                          and not exists (select 1 from public.inv_insumo_producto w where w.pregunta_id = q.id)))
                               from public.inv_insumo_preguntas q where q.location_id = p_local),
       'cambio_de_nombre', coalesce((select jsonb_agg(jsonb_build_object('codigo', c3.codigo, 'antes', c3.nombre_pos, 'ahora', c3.nombre_hoy) order by c3.pct desc)
                                      from c3 where c3.e1 and lower(btrim(coalesce(c3.nombre_hoy, ''))) <> lower(btrim(coalesce(c3.nombre_pos, '')))), '[]'::jsonb),
       'subieron_de_costo', null, 'subieron_de_costo_motivo', 'sale con el costo por plato (PR 9)'))
    into v_res;
  return v_res;
end $$;

-- ── 9. El gancho de la 229 (caso 27): un producto ligado no se pasa a otro ni se da de baja ─────────────────────────
-- Devuelve el motivo (texto para la persona) o null. Lo consultan inv_producto_reasignar y inv_lote_deshacer (229) y,
-- desde acá, inv_producto_activo al desactivar. Frena solo el juego que vale hoy o uno con fecha posterior: el que ya fue
-- reemplazado «desde hoy» queda para la historia y no traba. Se destraba ligando el ingrediente al producto que queda.
create or replace function public._inv_freno_baja_articulo(p_producto uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $function$
  select 'Este producto lo usa el ingrediente «' || i.nombre || '»: ligá «' || i.nombre || '» al producto que queda y probá de nuevo'
    from public.inv_insumo_producto v join public.inv_receta_insumos i on i.id = v.insumo_id
   where v.producto_id = p_producto and v.vigente
     and coalesce(v.vigente_desde, '-infinity'::date) >= public._inv_insumo_desde(v.location_id, v.insumo_id, public._recetario_hoy())
   order by lower(i.nombre), i.id
   limit 1
$function$;
revoke all on function public._inv_freno_baja_articulo(uuid) from public, anon, authenticated;

-- inv_producto_activo: el MISMO cuerpo de la 229 con un agregado (marcado «298»): desactivar consulta el gancho.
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
  -- 298 (caso 27): dar de baja un producto que un ingrediente tiene ligado frena (el gancho de la 229, ya lleno)
  if not p_activo and public._inv_freno_baja_articulo(p_id) is not null then
    raise exception '%', public._inv_freno_baja_articulo(p_id) using errcode = '22023';
  end if;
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

-- ── 10. Deshacer: inv_receta_lote_deshacer de la 292 con la rama de los lotes de vínculos (marcada «298») ────────────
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
  -- 298: los lotes de vínculos (lo que se vende, ingredientes) se deshacen con su regla; «publicar» sigue igual
  if l.tipo in ('venta', 'ingredientes') then
    if l.hecho_en < now() - interval '30 days' then raise exception 'pasaron más de 30 días: ya no se deshace' using errcode = '22023'; end if;
    v_res := public._inv_vinculos_lote_deshacer(p_lote, v_uid);
    update public.inv_receta_lotes set deshecho_por = v_uid, deshecho_en = now(), deshacer_resultado = v_res where id = p_lote;
    return v_res;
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


-- ── 11. Permisos ───────────────────────────────────────────────────────────────────────────────────────────────────
do $permisos298$
declare f text;
begin
  -- internas: nadie de afuera (las llaman las funciones de arriba, que corren como su dueño)
  foreach f in array array['public._inv_vinculo_factor(text,text,numeric,numeric,numeric,text,text,numeric)',
                           'public._inv_vinculo_cambio_medida(text,text,numeric,numeric,text,text,numeric)',
                           'public._inv_insumo_desde(text,uuid,date)', 'public._inv_vinculo_llave(text,text,text)',
                           'public._inv_vinculo_candados(text,text[],uuid[])',
                           'public._inv_receta_pos_vigente(text,text,date)', 'public._inv_insumo_vinculos(text,uuid,date)',
                           'public._inv_vinculos_rol(text)', 'public._inv_conversion_avisos(text,text,numeric)',
                           'public._inv_vinculos_lote_deshacer(uuid,uuid)', 'public._inv_productos_del_area(text,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  -- con sesión (adentro miran rol, local y, en las del jefe, jefe vigente del área). Nada ejecutable por anon.
  foreach f in array array['public.inv_receta_pos_lote(uuid,text,jsonb)', 'public.inv_insumo_producto_lote(uuid,text,jsonb)',
                           'public.inv_insumo_pregunta_crear(uuid,text,text,uuid,text,uuid)', 'public.inv_insumo_pregunta_anular(uuid)',
                           'public.inv_insumo_preguntas_jefe(text,text,uuid,text)',
                           'public.inv_insumo_pregunta_responder(text,text,uuid,uuid,uuid[],numeric,boolean,text)',
                           'public.inv_insumo_preguntas(text,text)', 'public.inv_vinculos(text)', 'public.inv_recetas_salud(text,integer)',
                           'public.inv_receta_lote_deshacer(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $permisos298$;

comment on function public.inv_recetas_salud(text, integer) is
  'Mig 298. Salud de recetas: venta con decisión, con ficha publicada y con costo confiable (la métrica), y lo que frena cada escalón. Sin colones. Gerencia de ese local.';
comment on function public._inv_vinculo_factor(text, text, numeric, numeric, numeric, text, text, numeric) is
  'Mig 298. Lo que da una unidad de stock en unidades base del ingrediente (contenido × conversión × aprovechamiento). Medidas distintas sin conversión, o que cambiaron desde que se ligó: null (nunca 1).';

commit;
