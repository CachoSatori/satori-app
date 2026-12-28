-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 328 · Apple Wallet: los iPhone que tienen la tarjeta del Club, y a cuáles avisar         ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes de aplicarse en cualquier base (staging incluida). No enciende nada: la bandera
-- `club_config.wallet_apple_activo` (150) sigue como está, en false.
--
-- Qué agrega: dos tablas, una secuencia y diez funciones, las tres piezas que pide Apple para actualizar un pase.
--   · club_apple_aparatos   el identificador que inventa Apple para el iPhone y su dirección de avisos (push token).
--   · club_apple_registros  qué pase tiene cada iPhone, y si le falta un aviso (cambio > avisado).
--   · club_apple_serie      el número de la tarjeta: la persona y una huella de sus tokens. Sin columna nueva: al «Regenerar» o «Revocar» el
--                           botón Canjear, «Regenerar QR» o cambiar el link del portal, cambia sola y la tarjeta anterior queda reemplazada
--                           (Apple no deja cambiarle el token a una ya entregada). Revocado = sin tarjeta hasta que se regenere.
--   · funciones             registrar, borrar, listar cambiados, encolar, pendientes, avisado, token muerto, bandera y último cambio.
-- Sin datos personales: ni nombre, ni teléfono, ni modelo del aparato; solo el id del miembro y códigos al azar de Apple.
-- Acceso: RLS sin políticas y sin permisos para anon ni authenticated; las funciones, solo service_role (el Edge club-pase).
--
-- Por qué un aviso no se pierde: `club_apple_encolar` lee la cola que ya existe (club_pase_eventos, 150), marca los
-- registros y mueve el cursor `apple` en UNA transacción; la marca se apaga solo cuando Apple aceptó el aviso.
--   · Los eventos de los últimos 30 segundos esperan a la pasada siguiente: el número de evento se toma antes del commit, y
--     sin esa espera uno que confirma tarde quedaría detrás del cursor.
--   · Un registro nuevo nace con aviso pendiente: el pase pudo cambiar entre que se bajó y que el iPhone se registró.
--   · `cambio` lo reparte una sola transacción a la vez (candado): es la marca que Apple devuelve en «dame lo que cambió
--     desde…», y con dos a la vez una menor podría aparecer después de una mayor.
-- No toca eventos, pases emitidos, Google, créditos, cash_movements (I5) ni sagrados. Sin cron y sin red.
-- Vuelta atrás: scripts/sql/328_rollback.sql. Pruebas y mutaciones: scripts/sql/328_pruebas.py.

begin;

do $guarda328$
begin
  if to_regclass('public.club_pase_eventos') is null or to_regclass('public.club_pase_cursor') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_config' and column_name = 'wallet_apple_activo') then
    raise exception '328: falta la base del Club (150): se para sin tocar nada';
  end if;
  if to_regclass('public.club_apple_aparatos') is not null or to_regclass('public.club_apple_registros') is not null then
    raise exception '328: las tablas ya existen: se para sin tocar nada';
  end if;
end $guarda328$;

-- ── 1. Tablas ──
create table public.club_apple_aparatos (
  aparato        text        primary key check (aparato ~ '^[A-Za-z0-9_-]{8,128}$'),
  push_token     text        not null check (push_token ~* '^[0-9a-f]+$' and length(push_token) between 32 and 512),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()          -- última vez que el iPhone se registró
);
create index club_apple_aparatos_push_idx on public.club_apple_aparatos (push_token);
comment on table public.club_apple_aparatos is
  '328: iPhone con una tarjeta del Club en Apple Wallet (identificador y push token que da Apple). Sin datos personales. Solo service_role.';

create table public.club_apple_registros (
  aparato      text        not null references public.club_apple_aparatos (aparato) on delete cascade,
  pass_type_id text        not null check (pass_type_id ~ '^pass\.[a-z0-9.-]{3,100}$'),   -- por ambiente: una copia de prod en staging no avisa
  serie        text        not null check (serie ~ '^[0-9a-f-]{36}\.[0-9a-f]{32}$'),
  miembro_id   uuid        not null references public.club_miembros (id) on delete cascade,
  cambio       bigint      not null,
  avisado      bigint      not null default 0,
  cerrada      boolean     not null default false,             -- ya no es la serie vigente: se avisa UNA vez, para que baje su anulación
  intentado_en timestamptz,
  creado_en    timestamptz not null default now(),
  primary key (aparato, pass_type_id, serie),
  check (left(serie, 36) = miembro_id::text)
);
create index club_apple_registros_miembro_idx on public.club_apple_registros (miembro_id);
create index club_apple_registros_pendiente_idx on public.club_apple_registros (pass_type_id) where cambio > avisado;
comment on table public.club_apple_registros is
  '328: qué pase tiene cada iPhone. cambio > avisado = falta avisarle. cambio es también la marca «desde» que maneja Apple. Solo service_role.';

create sequence public.club_apple_cambio_seq as bigint;

alter table public.club_apple_aparatos enable row level security;
alter table public.club_apple_registros enable row level security;
revoke all on public.club_apple_aparatos, public.club_apple_registros from public, anon, authenticated;
revoke all on sequence public.club_apple_cambio_seq from public, anon, authenticated;

-- ── 2. Lo que llama el iPhone (a través del Edge, que ya comprobó el token del pase) ──
-- La huella no deja sacar los tokens (son 256 bits al azar) y no se repite: null solo si la persona no existe o su token está revocado.
create function public.club_apple_serie(p_miembro uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select m.id || '.' || left(encode(sha256(convert_to(m.token_pase || '|' || m.token_portal, 'UTF8')), 'hex'), 32)
    from public.club_miembros m where m.id = p_miembro and m.token_pase is not null
$$;

create function public.club_apple_registrar(p_aparato text, p_push_token text, p_tipo text, p_serie text)
returns text language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_estaba boolean; v_miembro uuid := left(p_serie, 36)::uuid;
begin
  if not exists (select 1 from public.club_miembros where id = v_miembro) then return 'sin_miembro'; end if;
  if public.club_apple_serie(v_miembro) is distinct from p_serie then return 'reemplazada'; end if;
  perform pg_advisory_xact_lock(hashtextextended('club_apple_cambio', 0));
  v_estaba := exists (select 1 from public.club_apple_registros where aparato = p_aparato and pass_type_id = p_tipo and serie = p_serie);
  -- 20 por persona; al llegar, cede el lugar el que hace más que no se registra (primero, los de tarjetas reemplazadas). Rechazar al nuevo
  -- dejaría a la persona sin poder cambiar de teléfono.
  if not v_estaba then
    delete from public.club_apple_registros r using (
      select x.aparato, x.serie from public.club_apple_registros x join public.club_apple_aparatos a on a.aparato = x.aparato
       where x.miembro_id = v_miembro and x.pass_type_id = p_tipo
       order by x.cerrada, a.actualizado_en desc, x.cambio desc offset 19) v
     where r.aparato = v.aparato and r.serie = v.serie and r.pass_type_id = p_tipo;
    if found then
      delete from public.club_apple_aparatos a where not exists (select 1 from public.club_apple_registros o where o.aparato = a.aparato);
    end if;
  end if;
  insert into public.club_apple_aparatos (aparato, push_token) values (p_aparato, p_push_token)
    on conflict (aparato) do update set push_token = excluded.push_token, actualizado_en = now();
  if v_estaba then return 'ya_estaba'; end if;
  insert into public.club_apple_registros (aparato, pass_type_id, serie, miembro_id, cambio)
    values (p_aparato, p_tipo, p_serie, v_miembro, nextval('public.club_apple_cambio_seq'));
  return 'nuevo';
end $$;

create function public.club_apple_borrar(p_aparato text, p_tipo text, p_serie text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('club_apple_cambio', 0));
  delete from public.club_apple_registros where aparato = p_aparato and pass_type_id = p_tipo and serie = p_serie;
  delete from public.club_apple_aparatos a where a.aparato = p_aparato
     and not exists (select 1 from public.club_apple_registros r where r.aparato = a.aparato);
end $$;

-- Los pases de ESTE iPhone que cambiaron desde la marca (null = todos), con la forma que espera Apple. null = ninguno.
create function public.club_apple_cambiados(p_aparato text, p_tipo text, p_desde bigint)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when count(*) > 0 then jsonb_build_object('serialNumbers', jsonb_agg(r.serie order by r.serie), 'lastUpdated', max(r.cambio)::text) end
    from public.club_apple_registros r
   where r.aparato = p_aparato and r.pass_type_id = p_tipo and r.cambio > coalesce(p_desde, 0)
$$;

-- ── 3. Los avisos ──
create function public.club_apple_encolar()
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_de bigint; v_hasta bigint; v_cambio bigint; v_n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('club_apple_cambio', 0));
  insert into public.club_pase_cursor (nombre) values ('apple') on conflict (nombre) do nothing;
  select ultimo_id into v_de from public.club_pase_cursor where nombre = 'apple' for update;
  select max(e.id) into v_hasta from public.club_pase_eventos e
   where e.id > v_de and e.id < coalesce((select min(x.id) from public.club_pase_eventos x
                                           where x.id > v_de and x.creado_en > now() - interval '30 seconds'), 9223372036854775807);
  if v_hasta is null then return 0; end if;
  v_cambio := nextval('public.club_apple_cambio_seq');
  update public.club_apple_registros r set cambio = v_cambio, cerrada = public.club_apple_serie(r.miembro_id) is distinct from r.serie
   where not r.cerrada and (exists (select 1 from public.club_pase_eventos e where e.id > v_de and e.id <= v_hasta and e.miembro_id is null)   -- promociones, valor del crédito: todos
      or r.miembro_id in (select e.miembro_id from public.club_pase_eventos e where e.id > v_de and e.id <= v_hasta and e.miembro_id is not null));
  get diagnostics v_n = row_count;
  update public.club_pase_cursor set ultimo_id = v_hasta, guardado_en = now() where nombre = 'apple';
  return v_n;
end $$;

-- Un aviso por iPhone aunque tenga varios pases. Los que nunca se intentaron, primero: uno que falla siempre no tapa al resto.
create function public.club_apple_pendientes(p_tipo text, p_limite integer default 1000)
returns table (aparato text, push_token text, cambio bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.aparato, a.push_token, max(r.cambio)
    from public.club_apple_registros r join public.club_apple_aparatos a on a.aparato = r.aparato
   where r.pass_type_id = p_tipo and r.cambio > r.avisado
   group by r.aparato, a.push_token
   order by max(r.intentado_en) nulls first, r.aparato
   limit least(greatest(coalesce(p_limite, 1000), 1), 2000)
$$;

-- p_cambio = lo que se avisó: un cambio que llegó mientras tanto sigue pendiente.
create function public.club_apple_avisado(p_tipo text, p_aparato text, p_cambio bigint, p_ok boolean)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  update public.club_apple_registros
     set intentado_en = now(), avisado = case when p_ok then greatest(avisado, least(cambio, p_cambio)) else avisado end
   where aparato = p_aparato and pass_type_id = p_tipo and cambio > avisado
$$;

-- p_desde = desde cuándo Apple lo da por muerto: si el iPhone se volvió a registrar después, se queda.
create function public.club_apple_token_muerto(p_push_token text, p_desde timestamptz default null)
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_n integer;
begin
  delete from public.club_apple_aparatos where push_token = p_push_token and actualizado_en <= coalesce(p_desde, now());
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── 4. Lo que consulta el Edge ──
create function public.club_apple_activo(p_miembro uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select c.wallet_apple_activo and m.token_pase is not null from public.club_miembros m join public.club_config c on c.location_id = m.location_id
                    where m.id = p_miembro), false)
$$;

create function public.club_apple_ultimo_cambio(p_miembro uuid)
returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select greatest((select max(e.creado_en) from public.club_pase_eventos e where e.miembro_id = p_miembro),
                  (select max(e.creado_en) from public.club_pase_eventos e where e.miembro_id is null))
$$;

-- ── 5. Permisos, y comprobación ──
do $permisos328$
declare f text;
begin
  foreach f in array array['club_apple_serie(uuid)', 'club_apple_registrar(text,text,text,text)', 'club_apple_borrar(text,text,text)', 'club_apple_cambiados(text,text,bigint)',
                           'club_apple_encolar()', 'club_apple_pendientes(text,integer)', 'club_apple_avisado(text,text,bigint,boolean)',
                           'club_apple_token_muerto(text,timestamptz)', 'club_apple_activo(uuid)', 'club_apple_ultimo_cambio(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
    if has_function_privilege('anon', 'public.' || f, 'EXECUTE') or has_function_privilege('authenticated', 'public.' || f, 'EXECUTE') then
      raise exception '328: % quedó abierta', f;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.club_apple_aparatos', 'SELECT') or has_table_privilege('authenticated', 'public.club_apple_registros', 'SELECT') then
    raise exception '328: las tablas quedaron abiertas';
  end if;
end $permisos328$;

commit;
