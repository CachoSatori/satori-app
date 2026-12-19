-- 283 (bloque operacion3) · Club: encargado del negocio, vínculo miembro↔negocio↔rol, meta grupal del equipo con su
-- invitación grupal en caja, top 3 mensual con el beneficio sorpresa (registro) y el portal del encargado.
--
-- Decisiones del dueño (18-dic; spec completa en el PR):
--   1. Encargado: UNO por negocio, el que el negocio diga. Es un MIEMBRO del Club (no un teléfono suelto). Owner o manager
--      del local lo elige desde la ficha del negocio buscando miembros por nombre o WhatsApp; si no existe, se da de alta
--      normal (Miembros → Nuevo). Cambiarlo deja historial.
--   2. Un miembro puede estar ligado a varios negocios con rol distinto en cada uno. El vínculo nuevo AGREGA: no cambia
--      club_miembros.negocio_id (canje, ranking, portal y caja lo siguen usando igual) ni club_miembro_roles.
--   3. Portal del encargado (club-web, mismo token del portal): ranking de su equipo (nombre de pila y tarjetas del mes;
--      NUNCA datos de clientes), avance hacia la meta, lo ganado y su propio QR. Varios vínculos → una sección por negocio.
--   4. Regla A: una vez por mes la app arma el top 3 de negocios del ranking y se lo muestra al OWNER; el owner decide el
--      beneficio sorpresa del encargado de cada uno y la app registra qué se entregó, a quién y cuándo. Nada automático.
--   5. Regla B: meta grupal = 10 tarjetas del equipo en el mes (club_config.equipo_meta_tarjetas, la cambia el owner). Si
--      se cumple, el equipo gana una invitación grupal: 1 crédito por cada integrante que venga, en UNA visita grupal (no
--      se reparte). Vence a los club_config.invitacion_grupal_vence_dias (60) días. En caja, al escanear el QR del
--      encargado: «Invitación grupal del equipo», el cajero carga cuántos vinieron y se registra de una sola vez; un uso.
--   6. Aviso por WhatsApp al encargado (cumplió la meta / quedó en el top 3): el manager u owner abre wa.me con el texto
--      armado. Nada se envía solo.
--   7. Las tarjetas con origen 'migracion' (todas fechadas en noviembre) no cuentan: la meta y el ranking usan solo las
--      tarjetas de la app del mes real (la misma definición de club_ranking_negocios, 279).
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--   · club_config: equipo_meta_tarjetas (10) e invitacion_grupal_vence_dias (60). Las cambia el owner por la RLS de
--     club_config (como reserva_url) y quedan en club_config_historial por su trigger. equipo_meta_desde (2026-12-01, el
--     mes de la decisión del dueño): los meses anteriores NO dan invitación (en prod, al 18-dic, un negocio tenía 10
--     tarjetas de la app en noviembre; sin este corte ganaría una invitación retroactiva).
--   · Tablas nuevas (RLS encendida, sin políticas ni grants: se llega solo por funciones):
--       club_miembro_negocios   vínculo miembro ↔ negocio ↔ rol con vigencia (desde/hasta, quién). Hoy el único rol es
--                               'encargado' (uno vigente por negocio, índice único parcial); un miembro puede ser
--                               encargado de varios negocios.
--       club_invitaciones_grupales  una por negocio y mes en que el equipo cumplió la meta (se materializa al leer: ver
--                               _club_invitaciones_materializar), con la meta y las tarjetas de ese momento y su
--                               vencimiento.
--       club_invitacion_usos    el uso en caja (como club_cumple_usos de la 175): integrantes, créditos (= integrantes),
--                               valor del crédito de ese día, pedido/factura del PoS, quién y cuándo. Uno vigente por
--                               invitación; solo el owner lo deshace (con nota) y la invitación vuelve a estar disponible.
--       club_negocio_beneficios el beneficio sorpresa que el owner entregó al encargado de un negocio del top 3 del mes.
--   · Las invitaciones NO pasan por club_movimientos ni por el saldo del encargado: son del equipo, no del encargado.
--   · Funciones (todas SECURITY DEFINER con search_path fijo):
--       gerencia (owner y manager del local del negocio; cajero, contador y resto 42501; _club_negocio_gerencia de la 279):
--         club_negocio_encargado_candidatos(negocio, q)   buscar miembros activos del local por nombre o WhatsApp
--         club_negocio_encargado_asignar(negocio, miembro)  pone o cambia el encargado (cierra el anterior: historial)
--         club_negocio_encargado_quitar(negocio)
--         club_negocio_encargado_ficha(negocio, mes)       encargado, historial, meta del mes, equipo, invitaciones,
--                                                          beneficios y puesto en el ranking del mes
--         club_negocio_aviso_encargado(negocio, motivo, mes)  datos para el wa.me (motivo 'meta' | 'top3'); auditado
--       owner: club_negocios_top3(mes, local) · club_negocio_beneficio_registrar(negocio, mes, beneficio, entregado_en)
--              · club_negocio_beneficio_anular(id, nota) · club_invitacion_uso_deshacer(uso, nota)
--       caja (owner, manager y cajero del local del miembro): club_invitacion_grupal_caja(miembro) y
--         club_invitacion_grupal_usar(invitacion, miembro, integrantes, pos, op, codigo)
--       pública: club_invitacion_codigo_generar(token) → el código de canje /k/ (6 caracteres, 10 min) del encargado para
--         la invitación (la misma tabla club_codigos_canje y el mismo resolver de la caja; sin exigir saldo).
--   · Antifraude (verificador independiente, ronda 2): la invitación se usa SOLO con un código de canje /k/ vigente del
--     encargado (el mismo de los canjes o el que genera su portal para la invitación). La base lo exige y lo consume
--     (invalidado_en + club_invitacion_usos.codigo_canje_id único; el check de club_codigos_canje ata usado_en a un
--     movimiento y la invitación no crea movimiento). Código malo, vencido o usado: se anota en club_canje_intentos y
--     cuenta para el bloqueo de 15 minutos, como el canje. Integrantes ≤ equipo activo + encargado Y ≤ pax del pedido.
--       pública (anon con el header de club-web, como club_portal): club_portal_encargado(token)
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · No reemplaza ninguna función: club_portal, club_portal_datos, club_resolver__nucleo, club_canje*, club_saldo*,
--     club_ranking_negocios y club_negocio_ficha (279) quedan iguales (las huellas se comparan en las pruebas).
--   · No cambia club_miembros.negocio_id ni club_miembro_roles. No escribe club_movimientos ni cash_movements (I5).
--     Sin pg_net. Sagrados no.
--
-- Vuelta atrás: scripts/sql/283_rollback.sql. Pruebas: scripts/sql/283_pruebas.sql (+ .py), en transacción descartada.
begin;

do $g283$
begin
  if to_regprocedure('public._club_negocio_gerencia(uuid)') is null or to_regprocedure('public.club_ranking_negocios(date,text)') is null
     or to_regprocedure('public.club_web_ok()') is null or to_regprocedure('public.club_pos_ref(jsonb,text)') is null
     or to_regprocedure('public.club_codigo_hash(text)') is null or to_regprocedure('public.club_canje_bloqueado(uuid,uuid)') is null
     or to_regprocedure('public.club_gen_codigo(integer)') is null or to_regclass('public.club_codigos_canje') is null
     or to_regprocedure('public.club_exigir_local(text)') is null or to_regprocedure('public.club_auditar(text,text,uuid,jsonb,jsonb)') is null
     or to_regprocedure('public.club_nombre_limpio(text)') is null or to_regprocedure('public.club_norm_texto(text)') is null
     or to_regprocedure('public.club_miembro_por_telefono(text)') is null or to_regprocedure('public.club_norm_telefono(text)') is null
     or to_regprocedure('public.club_local(text,boolean)') is null or to_regclass('public.club_negocios_contacto') is null then
    raise exception '283: falta la 279 o funciones del Club (150/243): se para sin tocar nada';
  end if;
  if to_regclass('public.club_miembro_negocios') is not null or to_regclass('public.club_invitaciones_grupales') is not null
     or to_regprocedure('public.club_portal_encargado(text)') is not null then
    raise exception '283: ya está aplicada (club_miembro_negocios existe): se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'club_config'
              and column_name in ('equipo_meta_tarjetas', 'invitacion_grupal_vence_dias', 'equipo_meta_desde')) then
    raise exception '283: club_config ya tiene las columnas de la meta: se para sin tocar nada';
  end if;
end
$g283$;

-- ── Config del local: meta del equipo y vencimiento de la invitación ─────────────────────────
alter table public.club_config
  add column equipo_meta_tarjetas integer not null default 10 check (equipo_meta_tarjetas between 1 and 500),
  add column invitacion_grupal_vence_dias integer not null default 60 check (invitacion_grupal_vence_dias between 1 and 365),
  add column equipo_meta_desde date not null default date '2026-12-01' check (extract(day from equipo_meta_desde) = 1);

-- ── Vínculo miembro ↔ negocio ↔ rol (con vigencia) ───────────────────────────────────────────
create table public.club_miembro_negocios (
  id            bigint generated always as identity primary key,
  miembro_id    uuid not null references public.club_miembros(id),
  negocio_id    uuid not null references public.club_negocios(id) on delete cascade,
  rol           text not null check (rol in ('encargado')),
  desde         timestamptz not null default now(),
  hasta         timestamptz,
  asignado_por  uuid,
  terminado_por uuid,
  motivo_fin    text check (motivo_fin is null or motivo_fin in ('reemplazo', 'quitado')),
  check (hasta is null or hasta >= desde),
  check ((hasta is null) = (motivo_fin is null))
);
create unique index club_miembro_negocios_encargado_uq on public.club_miembro_negocios (negocio_id) where rol = 'encargado' and hasta is null;
create index club_miembro_negocios_miembro_idx on public.club_miembro_negocios (miembro_id) where hasta is null;
create index club_miembro_negocios_negocio_idx on public.club_miembro_negocios (negocio_id, desde desc);
alter table public.club_miembro_negocios enable row level security;
revoke all on table public.club_miembro_negocios from public, anon, authenticated;

-- ── Invitación grupal del equipo (una por negocio y mes en que cumplió la meta) ──────────────
create table public.club_invitaciones_grupales (
  id           uuid primary key default gen_random_uuid(),
  location_id  text not null,
  negocio_id   uuid not null references public.club_negocios(id) on delete cascade,
  mes          date not null check (extract(day from mes) = 1),
  meta         integer not null check (meta > 0),
  tarjetas     integer not null check (tarjetas >= meta),
  ganada_en    timestamptz not null,
  vence_en     timestamptz not null,
  creada_en    timestamptz not null default now(),
  unique (negocio_id, mes),
  check (vence_en > ganada_en)
);
create index club_invitaciones_grupales_loc_idx on public.club_invitaciones_grupales (location_id, mes desc);
alter table public.club_invitaciones_grupales enable row level security;
revoke all on table public.club_invitaciones_grupales from public, anon, authenticated;

create table public.club_invitacion_usos (
  id                uuid primary key default gen_random_uuid(),
  invitacion_id     uuid not null references public.club_invitaciones_grupales(id) on delete cascade,
  location_id       text not null,
  encargado_id      uuid not null references public.club_miembros(id),
  integrantes       integer not null check (integrantes between 1 and 100),
  creditos          numeric not null check (creditos > 0),
  valor_credito_crc integer not null check (valor_credito_crc > 0),
  factura_pos       text,
  pos_ref           jsonb,
  visita_clave      text,
  client_op_id      uuid not null unique,
  codigo_canje_id   uuid not null unique references public.club_codigos_canje(id),
  usada_en          timestamptz not null default now(),
  usada_por         uuid,
  deshecho_en       timestamptz,
  deshecho_por      uuid,
  deshecho_nota     text,
  check (creditos = integrantes),
  check ((deshecho_en is null) = (deshecho_por is null) and (deshecho_en is null) = (deshecho_nota is null)),
  check (deshecho_nota is null or length(btrim(deshecho_nota)) between 5 and 300)
);
create unique index club_invitacion_usos_vigente_uq on public.club_invitacion_usos (invitacion_id) where deshecho_en is null;
alter table public.club_invitacion_usos enable row level security;
revoke all on table public.club_invitacion_usos from public, anon, authenticated;

-- ── Beneficio sorpresa del top 3 (lo decide y lo registra el owner) ──────────────────────────
create table public.club_negocio_beneficios (
  id             bigint generated always as identity primary key,
  location_id    text not null,
  negocio_id     uuid not null references public.club_negocios(id) on delete cascade,
  mes            date not null check (extract(day from mes) = 1),
  puesto         integer not null check (puesto between 1 and 3),
  miembro_id     uuid not null references public.club_miembros(id),
  beneficio      text not null check (length(btrim(beneficio)) between 3 and 300),
  entregado_en   date not null,
  registrado_por uuid,
  registrado_en  timestamptz not null default now(),
  anulado_en     timestamptz,
  anulado_por    uuid,
  anulado_nota   text,
  check ((anulado_en is null) = (anulado_por is null) and (anulado_en is null) = (anulado_nota is null)),
  check (anulado_nota is null or length(btrim(anulado_nota)) between 5 and 300)
);
create unique index club_negocio_beneficios_mes_uq on public.club_negocio_beneficios (negocio_id, mes) where anulado_en is null;
alter table public.club_negocio_beneficios enable row level security;
revoke all on table public.club_negocio_beneficios from public, anon, authenticated;

-- ── Internas ─────────────────────────────────────────────────────────────────────────────────
-- Tarjetas del equipo de un negocio en el mes CR: la definición de club_ranking_negocios (279): tipo 'tarjeta', origen
-- 'app' (la carga inicial de noviembre, origen 'migracion', y el papel no cuentan), de los miembros cuyo negocio_id es el
-- negocio, con fecha_visita en el mes CR.
create function public._club_equipo_tarjetas_mes(p_negocio uuid, p_mes date)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::int
    from public.club_movimientos v join public.club_miembros m on m.id = v.miembro_id
   where m.negocio_id = p_negocio and v.tipo = 'tarjeta' and v.origen = 'app'
     and v.fecha_visita >= date_trunc('month', p_mes)::timestamp at time zone 'America/Costa_Rica'
     and v.fecha_visita < (date_trunc('month', p_mes) + interval '1 month')::timestamp at time zone 'America/Costa_Rica'
$$;

-- Encargado vigente de un negocio (null si no tiene).
create function public._club_encargado_de(p_negocio uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select v.miembro_id from public.club_miembro_negocios v
   where v.negocio_id = p_negocio and v.rol = 'encargado' and v.hasta is null
$$;

-- Nombre de pila (primera palabra del nombre limpio): es lo único del equipo que ve el encargado.
create function public._club_nombre_pila(p text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select nullif(initcap(split_part(public.club_nombre_limpio(p), ' ', 1)), '')
$$;

-- Materializa la invitación grupal de un negocio para el mes actual y el anterior (hora CR) si el equipo llegó a la meta
-- del local (la vigente al materializar). ganada_en = la hora de la tarjeta que alcanzó la meta; vence ganada_en + N días.
-- Idempotente (unique negocio+mes). Solo negocios activos con el Club del local cargado y meses desde equipo_meta_desde.
create function public._club_invitaciones_materializar(p_negocio uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype;
  v_cfg public.club_config%rowtype;
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_mes date;
  v_t   int;
  v_en  timestamptz;
begin
  select * into v_n from public.club_negocios where id = p_negocio;
  if not found or not v_n.activo then
    return;
  end if;
  select * into v_cfg from public.club_config where location_id = v_n.location_id;
  if not found then
    return;
  end if;
  foreach v_mes in array array[date_trunc('month', v_hoy)::date, (date_trunc('month', v_hoy) - interval '1 month')::date] loop
    continue when v_mes < v_cfg.equipo_meta_desde;
    continue when exists (select 1 from public.club_invitaciones_grupales g where g.negocio_id = p_negocio and g.mes = v_mes);
    v_t := public._club_equipo_tarjetas_mes(p_negocio, v_mes);
    continue when v_t < v_cfg.equipo_meta_tarjetas;
    select x.fecha_visita into v_en
      from (select v.fecha_visita
              from public.club_movimientos v join public.club_miembros m on m.id = v.miembro_id
             where m.negocio_id = p_negocio and v.tipo = 'tarjeta' and v.origen = 'app'
               and v.fecha_visita >= v_mes::timestamp at time zone 'America/Costa_Rica'
               and v.fecha_visita < (v_mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica'
             order by v.fecha_visita, v.id
             offset v_cfg.equipo_meta_tarjetas - 1 limit 1) x;
    insert into public.club_invitaciones_grupales (location_id, negocio_id, mes, meta, tarjetas, ganada_en, vence_en)
    values (v_n.location_id, p_negocio, v_mes, v_cfg.equipo_meta_tarjetas, v_t, v_en,
            v_en + make_interval(days => v_cfg.invitacion_grupal_vence_dias))
    on conflict (negocio_id, mes) do nothing;
  end loop;
end;
$$;

-- Estado de una invitación: disponible | usada | vencida.
create function public._club_invitacion_estado(p_inv public.club_invitaciones_grupales)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from public.club_invitacion_usos u where u.invitacion_id = p_inv.id and u.deshecho_en is null) then 'usada'
    when p_inv.vence_en <= now() then 'vencida'
    else 'disponible' end
$$;

-- Tope de integrantes de la visita grupal: el equipo activo del negocio, más el encargado si no es parte de él.
create function public._club_invitacion_max(p_negocio uuid)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (select count(*)::int from public.club_miembros m where m.negocio_id = p_negocio and m.estado = 'activo')
       + case when exists (select 1 from public.club_miembro_negocios v join public.club_miembros m on m.id = v.miembro_id
                            where v.negocio_id = p_negocio and v.rol = 'encargado' and v.hasta is null
                              and m.negocio_id is distinct from p_negocio) then 1 else 0 end
$$;

-- Equipo del negocio en el mes: nombre de pila y tarjetas (sin ids, teléfonos ni nada de clientes). Activos y quien
-- tuvo tarjetas en el mes. Orden: más tarjetas primero.
create function public._club_equipo_ranking(p_negocio uuid, p_mes date)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('nombre', x.nombre, 'tarjetas', x.tarjetas) order by x.tarjetas desc, x.nombre), '[]'::jsonb)
    from (
      select public._club_nombre_pila(m.nombre) as nombre,
             (select count(*)::int from public.club_movimientos v
               where v.miembro_id = m.id and v.tipo = 'tarjeta' and v.origen = 'app'
                 and v.fecha_visita >= date_trunc('month', p_mes)::timestamp at time zone 'America/Costa_Rica'
                 and v.fecha_visita < (date_trunc('month', p_mes) + interval '1 month')::timestamp at time zone 'America/Costa_Rica') as tarjetas,
             m.estado
        from public.club_miembros m
       where m.negocio_id = p_negocio) x
   where x.estado = 'activo' or x.tarjetas > 0
$$;

-- ── Gerencia: buscar candidatos a encargado (miembros activos del local del negocio) ─────────
create function public.club_negocio_encargado_candidatos(p_negocio uuid, p_q text)
returns table (id uuid, nombre text, tipo text, negocio text, roles text[], encargado_de text[])
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_negocio);
  v_q   text := public.club_norm_texto(p_q);
  v_tel text;
  v_id  uuid;
  v_dig boolean;
  v_filas int;
begin
  -- WhatsApp completo (normalizado como el alta) → ese miembro; 4 dígitos → los que terminan así; si no, por nombre.
  begin v_tel := public.club_norm_telefono(p_q); exception when others then v_tel := null; end;
  if v_tel is not null then
    v_id := public.club_miembro_por_telefono(v_tel);
  end if;
  v_dig := v_tel is null and v_q ~ '^[0-9]{4}$';
  if v_tel is null and not v_dig and length(coalesce(v_q, '')) < 3 then
    raise exception 'Escribí al menos 3 letras del nombre, el WhatsApp o sus últimos 4 dígitos' using errcode = 'P0001';
  end if;
  return query
    select m.id, public.club_nombre_limpio(m.nombre), m.tipo, n.nombre,
           coalesce((select array_agg(r.rol order by r.rol) from public.club_miembro_roles r where r.miembro_id = m.id and r.estado <> 'baja'), '{}'),
           coalesce((select array_agg(nn.nombre order by nn.nombre) from public.club_miembro_negocios v join public.club_negocios nn on nn.id = v.negocio_id
                      where v.miembro_id = m.id and v.rol = 'encargado' and v.hasta is null), '{}')
      from public.club_miembros m
      left join public.club_negocios n on n.id = m.negocio_id
     where m.location_id = v_n.location_id and m.estado = 'activo'
       and case when v_tel is not null then m.id = v_id
                when v_dig then exists (select 1 from public.club_miembros_contacto c where c.miembro_id = m.id and right(c.telefono, 4) = v_q)
                else public.club_norm_texto(m.nombre) like '%' || v_q || '%' end
     order by m.nombre
     limit 20;
  get diagnostics v_filas = row_count;
  perform public.club_auditar('buscar_encargado', 'club_negocios', v_n.id, null,
    jsonb_build_object('por', case when v_tel is not null then 'whatsapp' when v_dig then 'digitos_telefono' else 'texto' end, 'filas', v_filas));
end;
$$;

-- ── Gerencia: poner o cambiar el encargado (cierra el vigente: queda el historial) ───────────
create function public.club_negocio_encargado_asignar(p_negocio uuid, p_miembro uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_negocio);
  v_m   public.club_miembros%rowtype;
  v_ant uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('club_encargado:' || v_n.id::text, 0));
  select * into v_m from public.club_miembros m where m.id = p_miembro;
  if not found or v_m.estado <> 'activo' then
    raise exception 'Ese miembro no está activo en el Club: elegí otro o dalo de alta en Miembros' using errcode = 'P0001';
  end if;
  if v_m.location_id is distinct from v_n.location_id then
    raise exception 'Ese miembro es de otro local: el encargado tiene que ser del mismo local que el negocio' using errcode = 'P0001';
  end if;
  v_ant := public._club_encargado_de(v_n.id);
  if v_ant = p_miembro then
    raise exception 'Ya es el encargado de este negocio' using errcode = 'P0001';
  end if;
  if v_ant is not null then
    update public.club_miembro_negocios set hasta = now(), terminado_por = auth.uid(), motivo_fin = 'reemplazo'
     where negocio_id = v_n.id and rol = 'encargado' and hasta is null;
  end if;
  insert into public.club_miembro_negocios (miembro_id, negocio_id, rol, asignado_por) values (p_miembro, v_n.id, 'encargado', auth.uid());
  perform public.club_auditar('negocio_encargado', 'club_negocios', v_n.id,
    jsonb_build_object('encargado', v_ant), jsonb_build_object('encargado', p_miembro));
  return jsonb_build_object('encargado', p_miembro, 'anterior', v_ant);
end;
$$;

create function public.club_negocio_encargado_quitar(p_negocio uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_negocio);
  v_ant uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('club_encargado:' || v_n.id::text, 0));
  v_ant := public._club_encargado_de(v_n.id);
  if v_ant is null then
    raise exception 'Este negocio no tiene encargado' using errcode = 'P0001';
  end if;
  update public.club_miembro_negocios set hasta = now(), terminado_por = auth.uid(), motivo_fin = 'quitado'
   where negocio_id = v_n.id and rol = 'encargado' and hasta is null;
  perform public.club_auditar('negocio_encargado', 'club_negocios', v_n.id,
    jsonb_build_object('encargado', v_ant), jsonb_build_object('encargado', null));
end;
$$;

-- ── Gerencia: sección «Encargado y meta del equipo» de la ficha ──────────────────────────────
create function public.club_negocio_encargado_ficha(p_negocio uuid, p_mes date default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n    public.club_negocios%rowtype := public._club_negocio_gerencia(p_negocio);
  v_cfg  public.club_config%rowtype;
  v_mes  date := date_trunc('month', coalesce(p_mes, (now() at time zone 'America/Costa_Rica')::date))::date;
  v_enc  uuid;
  v_pto  int;
begin
  perform public._club_invitaciones_materializar(v_n.id);
  select * into v_cfg from public.club_config where location_id = v_n.location_id;
  v_enc := public._club_encargado_de(v_n.id);
  -- puesto en el ranking del mes (la misma función y orden del ranking; solo entre los que trajeron gente)
  select x.puesto into v_pto
    from (select r.negocio_id, row_number() over (order by r.personas desc, r.tarjetas desc, r.nombre) as puesto
            from public.club_ranking_negocios(v_mes, v_n.location_id) r where r.personas > 0) x
   where x.negocio_id = v_n.id;
  return jsonb_build_object(
    'mes', to_char(v_mes, 'YYYY-MM'),
    'meta', v_cfg.equipo_meta_tarjetas, 'vence_dias', v_cfg.invitacion_grupal_vence_dias,
    'tarjetas', public._club_equipo_tarjetas_mes(v_n.id, v_mes),
    'puesto', v_pto,
    'encargado', (select jsonb_build_object('id', m.id, 'nombre', public.club_nombre_limpio(m.nombre), 'tipo', m.tipo,
                                            'desde', v.desde, 'con_whatsapp', c.telefono is not null,
                                            'negocio_propio', n2.nombre,
                                            'roles', coalesce((select array_agg(r.rol order by r.rol) from public.club_miembro_roles r
                                                                where r.miembro_id = m.id and r.estado <> 'baja'), '{}'))
                    from public.club_miembro_negocios v join public.club_miembros m on m.id = v.miembro_id
                    left join public.club_miembros_contacto c on c.miembro_id = m.id
                    left join public.club_negocios n2 on n2.id = m.negocio_id
                   where v.negocio_id = v_n.id and v.rol = 'encargado' and v.hasta is null),
    'historial', coalesce((select jsonb_agg(jsonb_build_object('nombre', public.club_nombre_limpio(m.nombre), 'desde', v.desde,
                                                               'hasta', v.hasta, 'motivo_fin', v.motivo_fin) order by v.desde desc, v.id desc)
                             from public.club_miembro_negocios v join public.club_miembros m on m.id = v.miembro_id
                            where v.negocio_id = v_n.id and v.rol = 'encargado'), '[]'::jsonb),
    'equipo', public._club_equipo_ranking(v_n.id, v_mes),
    'invitaciones', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'mes', to_char(g.mes, 'YYYY-MM'), 'tarjetas', g.tarjetas,
                                                                  'meta', g.meta, 'ganada_en', g.ganada_en, 'vence_en', g.vence_en,
                                                                  'estado', public._club_invitacion_estado(g),
                                                                  'uso', (select jsonb_build_object('id', u.id, 'integrantes', u.integrantes,
                                                                                'creditos', u.creditos, 'monto_crc', u.creditos * u.valor_credito_crc,
                                                                                'usada_en', u.usada_en)
                                                                            from public.club_invitacion_usos u
                                                                           where u.invitacion_id = g.id and u.deshecho_en is null))
                                         order by g.mes desc)
                                from public.club_invitaciones_grupales g where g.negocio_id = v_n.id), '[]'::jsonb),
    'beneficios', coalesce((select jsonb_agg(jsonb_build_object('mes', to_char(b.mes, 'YYYY-MM'), 'puesto', b.puesto, 'beneficio', b.beneficio,
                                                                'entregado_en', b.entregado_en,
                                                                'a', public.club_nombre_limpio(m.nombre)) order by b.mes desc)
                              from public.club_negocio_beneficios b join public.club_miembros m on m.id = b.miembro_id
                             where b.negocio_id = v_n.id and b.anulado_en is null), '[]'::jsonb));
end;
$$;

-- ── Gerencia: datos del aviso por WhatsApp al encargado (la app arma el texto y abre wa.me) ──
create function public.club_negocio_aviso_encargado(p_negocio uuid, p_motivo text, p_mes date default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype := public._club_negocio_gerencia(p_negocio);
  v_mes date := date_trunc('month', coalesce(p_mes, (now() at time zone 'America/Costa_Rica')::date))::date;
  v_enc uuid;
  v_nom text;
  v_tel text;
  v_g   public.club_invitaciones_grupales%rowtype;
  v_pto int;
begin
  if p_motivo is null or p_motivo not in ('meta', 'top3') then
    raise exception 'Aviso no válido' using errcode = 'P0001';
  end if;
  v_enc := public._club_encargado_de(v_n.id);
  if v_enc is null then
    raise exception 'Este negocio no tiene encargado: elegilo primero' using errcode = 'P0001';
  end if;
  select public.club_nombre_limpio(m.nombre), c.telefono into v_nom, v_tel
    from public.club_miembros m left join public.club_miembros_contacto c on c.miembro_id = m.id where m.id = v_enc;
  if v_tel is null then
    raise exception 'El encargado no tiene WhatsApp cargado' using errcode = 'P0001';
  end if;
  if p_motivo = 'meta' then
    perform public._club_invitaciones_materializar(v_n.id);
    select * into v_g from public.club_invitaciones_grupales g where g.negocio_id = v_n.id and g.mes = v_mes;
    if v_g.id is null then
      raise exception 'El equipo todavía no llegó a la meta de ese mes' using errcode = 'P0001';
    end if;
  else
    select x.puesto into v_pto
      from (select r.negocio_id, row_number() over (order by r.personas desc, r.tarjetas desc, r.nombre) as puesto
              from public.club_ranking_negocios(v_mes, v_n.location_id) r where r.personas > 0) x
     where x.negocio_id = v_n.id;
    if v_pto is null or v_pto > 3 then
      raise exception 'Este negocio no quedó en el top 3 de ese mes' using errcode = 'P0001';
    end if;
  end if;
  perform public.club_auditar('negocio_aviso_encargado', 'club_negocios', v_n.id, null,
    jsonb_build_object('motivo', p_motivo, 'mes', to_char(v_mes, 'YYYY-MM')));
  return jsonb_build_object('motivo', p_motivo, 'nombre', v_nom, 'whatsapp', v_tel, 'negocio', v_n.nombre,
                            'mes', to_char(v_mes, 'YYYY-MM'), 'puesto', v_pto,
                            'tarjetas', v_g.tarjetas, 'meta', v_g.meta, 'vence_en', v_g.vence_en);
end;
$$;

-- ── Owner: top 3 del mes (Regla A) ───────────────────────────────────────────────────────────
create function public.club_negocios_top3(p_mes date, p_location text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_mes date;
begin
  if public.get_my_role() is null or public.get_my_role() <> 'owner' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_mes is null then
    raise exception 'Falta el mes' using errcode = 'P0001';
  end if;
  v_mes := date_trunc('month', p_mes)::date;
  p_location := public.club_local(p_location, false);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'puesto', x.puesto, 'negocio_id', x.negocio_id, 'nombre', x.nombre, 'tipo', x.tipo,
             'personas', x.personas, 'tarjetas', x.tarjetas,
             'encargado', (select jsonb_build_object('id', m.id, 'nombre', public.club_nombre_limpio(m.nombre))
                             from public.club_miembros m where m.id = public._club_encargado_de(x.negocio_id)),
             'beneficio', (select jsonb_build_object('id', b.id, 'beneficio', b.beneficio, 'entregado_en', b.entregado_en,
                                                     'a', public.club_nombre_limpio(m.nombre), 'registrado_en', b.registrado_en)
                             from public.club_negocio_beneficios b join public.club_miembros m on m.id = b.miembro_id
                            where b.negocio_id = x.negocio_id and b.mes = v_mes and b.anulado_en is null))
           order by x.puesto)
      from (select r.*, row_number() over (order by r.personas desc, r.tarjetas desc, r.nombre) as puesto
              from public.club_ranking_negocios(v_mes, p_location) r where r.personas > 0 order by puesto limit 3) x), '[]'::jsonb);
end;
$$;

create function public.club_negocio_beneficio_registrar(p_negocio uuid, p_mes date, p_beneficio text, p_entregado_en date)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n   public.club_negocios%rowtype;
  v_mes date;
  v_pto int;
  v_enc uuid;
  v_txt text := regexp_replace(btrim(coalesce(p_beneficio, '')), '\s+', ' ', 'g');
  v_id  bigint;
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
begin
  if public.get_my_role() is null or public.get_my_role() <> 'owner' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into v_n from public.club_negocios where id = p_negocio;
  if not found then
    raise exception 'Negocio no encontrado' using errcode = 'P0002';
  end if;
  if p_mes is null then
    raise exception 'Falta el mes' using errcode = 'P0001';
  end if;
  v_mes := date_trunc('month', p_mes)::date;
  if length(v_txt) not between 3 and 300 then
    raise exception 'Escribí qué se le entregó (de 3 a 300 caracteres)' using errcode = 'P0001';
  end if;
  if p_entregado_en is null or p_entregado_en > v_hoy or p_entregado_en < v_mes then
    raise exception 'La fecha de entrega tiene que ser de ese mes en adelante y no después de hoy' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('club_beneficio:' || v_n.id::text, 0));
  select x.puesto into v_pto
    from (select r.negocio_id, row_number() over (order by r.personas desc, r.tarjetas desc, r.nombre) as puesto
            from public.club_ranking_negocios(v_mes, v_n.location_id) r where r.personas > 0) x
   where x.negocio_id = v_n.id;
  if v_pto is null or v_pto > 3 then
    raise exception 'Ese negocio no quedó en el top 3 de ese mes' using errcode = 'P0001';
  end if;
  v_enc := public._club_encargado_de(v_n.id);
  if v_enc is null then
    raise exception 'Ese negocio no tiene encargado: elegilo en su ficha antes de registrar el beneficio' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.club_negocio_beneficios b where b.negocio_id = v_n.id and b.mes = v_mes and b.anulado_en is null) then
    raise exception 'Ya hay un beneficio registrado para ese negocio y ese mes: anulalo primero si hay que corregirlo' using errcode = 'P0001';
  end if;
  insert into public.club_negocio_beneficios (location_id, negocio_id, mes, puesto, miembro_id, beneficio, entregado_en, registrado_por)
  values (v_n.location_id, v_n.id, v_mes, v_pto, v_enc, v_txt, p_entregado_en, auth.uid())
  returning id into v_id;
  perform public.club_auditar('negocio_beneficio', 'club_negocios', v_n.id, null,
    jsonb_build_object('mes', to_char(v_mes, 'YYYY-MM'), 'puesto', v_pto, 'miembro', v_enc, 'beneficio_id', v_id));
  return v_id;
end;
$$;

create function public.club_negocio_beneficio_anular(p_id bigint, p_nota text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_b public.club_negocio_beneficios%rowtype;
  v_nota text := regexp_replace(btrim(coalesce(p_nota, '')), '\s+', ' ', 'g');
begin
  if public.get_my_role() is null or public.get_my_role() <> 'owner' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if length(v_nota) not between 5 and 300 then
    raise exception 'Escribí por qué se anula (de 5 a 300 caracteres)' using errcode = 'P0001';
  end if;
  select * into v_b from public.club_negocio_beneficios where id = p_id for update;
  if not found then
    raise exception 'No se encontró ese beneficio' using errcode = 'P0002';
  end if;
  if v_b.anulado_en is not null then
    raise exception 'Ese beneficio ya está anulado' using errcode = 'P0001';
  end if;
  update public.club_negocio_beneficios set anulado_en = now(), anulado_por = auth.uid(), anulado_nota = v_nota where id = p_id;
  perform public.club_auditar('negocio_beneficio_anulado', 'club_negocios', v_b.negocio_id, null,
    jsonb_build_object('beneficio_id', p_id));
end;
$$;

-- ── Caja: invitaciones disponibles del miembro escaneado (si es encargado de algún negocio) ──
create function public.club_invitacion_grupal_caja(p_miembro uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_m   public.club_miembros%rowtype;
  v_neg uuid;
begin
  if public.get_my_role() is null or public.get_my_role() not in ('owner', 'manager', 'cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into v_m from public.club_miembros m where m.id = p_miembro;
  if not found then
    raise exception 'Miembro no encontrado' using errcode = 'P0002';
  end if;
  perform public.club_exigir_local(v_m.location_id);
  if v_m.estado <> 'activo' then
    return '[]'::jsonb;
  end if;
  for v_neg in select v.negocio_id from public.club_miembro_negocios v where v.miembro_id = p_miembro and v.rol = 'encargado' and v.hasta is null loop
    perform public._club_invitaciones_materializar(v_neg);
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', g.id, 'negocio', n.nombre, 'mes', to_char(g.mes, 'YYYY-MM'), 'vence_en', g.vence_en,
                                        'max_integrantes', public._club_invitacion_max(g.negocio_id),
                                        'valor_credito_crc', c.valor_credito_crc) order by g.vence_en)
      from public.club_miembro_negocios v
      join public.club_invitaciones_grupales g on g.negocio_id = v.negocio_id
      join public.club_negocios n on n.id = g.negocio_id
      join public.club_config c on c.location_id = g.location_id
     where v.miembro_id = p_miembro and v.rol = 'encargado' and v.hasta is null
       and public._club_invitacion_estado(g) = 'disponible'), '[]'::jsonb);
end;
$$;

-- ── Caja: usar la invitación grupal (una vez; todos los integrantes en la misma visita; con el código /k/ del encargado) ──
create function public.club_invitacion_grupal_usar(p_invitacion uuid, p_miembro uuid, p_integrantes integer, p_pos jsonb, p_op uuid, p_codigo text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_g      public.club_invitaciones_grupales%rowtype;
  v_n      public.club_negocios%rowtype;
  v_cfg    public.club_config%rowtype;
  v_prev   public.club_invitacion_usos%rowtype;
  v_k      public.club_codigos_canje%rowtype;
  v_cod    text := upper(regexp_replace(coalesce(p_codigo, ''), '\s', '', 'g'));
  v_motivo text;
  v_pos    jsonb;
  v_max    int;
  v_pax    int;
  v_id     uuid;
begin
  if public.get_my_role() is null or public.get_my_role() not in ('owner', 'manager', 'cajero') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_op is null then
    raise exception 'Falta el id de la operación: cerrá la cuenta en pantalla y escaneá de nuevo' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('club_op:' || p_op::text, 0));
  select * into v_prev from public.club_invitacion_usos where client_op_id = p_op;
  if found then
    -- reintento de la misma operación (la red): devuelve lo mismo, sin otro registro
    if v_prev.invitacion_id is distinct from p_invitacion then
      raise exception 'Esta operación ya se usó para otro registro: cerrá la cuenta en pantalla y escaneá de nuevo' using errcode = 'P0001';
    end if;
    return jsonb_build_object('uso', v_prev.id, 'integrantes', v_prev.integrantes, 'creditos', v_prev.creditos,
                              'monto_crc', v_prev.creditos * v_prev.valor_credito_crc, 'repetido', true);
  end if;
  select * into v_g from public.club_invitaciones_grupales where id = p_invitacion for update;
  if not found then
    raise exception 'No se encontró la invitación grupal: escaneá de nuevo' using errcode = 'P0001';
  end if;
  perform public.club_exigir_local(v_g.location_id);
  perform public.club_local(v_g.location_id, true);
  select * into v_n from public.club_negocios where id = v_g.negocio_id;
  if public._club_encargado_de(v_g.negocio_id) is distinct from p_miembro then
    raise exception 'La invitación grupal se usa con el código del encargado de %: pedíselo', v_n.nombre using errcode = 'P0001';
  end if;
  if exists (select 1 from public.club_miembros m where m.id = p_miembro and m.estado <> 'activo') then
    raise exception 'El encargado está dado de baja: seguí con la cuenta sin la invitación' using errcode = 'P0001';
  end if;
  -- Código de canje /k/ del encargado (como club_canje_aplicar, R-01 y CLUB-AUD-38): candados por actor y por miembro, tope
  -- de intentos y el código vigente, del mismo miembro y sin usar. El intento malo queda anotado (por eso se devuelve el
  -- error en vez de abortar).
  perform pg_advisory_xact_lock(hashtextextended('club_intentos_actor:' || coalesce(auth.uid()::text, '-'), 0));
  perform pg_advisory_xact_lock(hashtextextended('club_intentos_miembro:' || p_miembro::text, 0));
  if public.club_canje_bloqueado(auth.uid(), p_miembro) then
    raise exception 'Demasiados códigos equivocados: esperá 15 minutos' using errcode = 'P0001';
  end if;
  if v_cod !~ '^[A-HJ-NP-Z2-9]{6}$' then
    v_motivo := 'Falta el código: pedile al encargado el código de su portal';
  else
    select * into v_k from public.club_codigos_canje k where k.codigo_hash = public.club_codigo_hash(v_cod) for update;
    v_motivo := case
      when not found or v_k.miembro_id <> p_miembro then 'Código no válido: pedile al encargado el código de su portal'
      when v_k.usado_en is not null or v_k.invalidado_en is not null then 'Ese código ya se usó o fue reemplazado: pedile uno nuevo'
      when v_k.vence_en <= now() then 'El código venció: pedile uno nuevo'
    end;
  end if;
  if v_motivo is not null then
    insert into public.club_canje_intentos (actor, miembro_id, motivo) values (auth.uid(), p_miembro, v_motivo);
    return jsonb_build_object('error', v_motivo);
  end if;
  case public._club_invitacion_estado(v_g)
    when 'usada' then raise exception 'Esta invitación grupal ya se usó (es de un solo uso)' using errcode = 'P0001';
    when 'vencida' then raise exception 'Esta invitación grupal venció el %', to_char(v_g.vence_en at time zone 'America/Costa_Rica', 'DD/MM/YYYY') using errcode = 'P0001';
    else null;
  end case;
  v_max := public._club_invitacion_max(v_g.negocio_id);
  if p_integrantes is null or p_integrantes < 1 or p_integrantes > v_max then
    raise exception 'Integrantes no válidos: de 1 a % (el equipo de %)', v_max, v_n.nombre using errcode = 'P0001';
  end if;
  v_pos := public.club_pos_ref(p_pos, v_g.location_id);
  if v_pos is null then
    raise exception 'Falta el pedido o la factura: elegí el pedido de la lista' using errcode = 'P0001';
  end if;
  -- (ronda 2) no más integrantes que personas en el pedido del PoS
  v_pax := nullif(v_pos->>'pax', '')::int;
  if v_pax is null then
    raise exception 'El pedido no tiene las personas (pax) cargadas en el PoS: cargalas y elegí el pedido de nuevo' using errcode = 'P0001';
  end if;
  if p_integrantes > v_pax then
    raise exception 'Integrantes no válidos: el pedido tiene % personas', v_pax using errcode = 'P0001';
  end if;
  select * into v_cfg from public.club_config where location_id = v_g.location_id;
  insert into public.club_invitacion_usos (invitacion_id, location_id, encargado_id, integrantes, creditos, valor_credito_crc,
                                           factura_pos, pos_ref, visita_clave, client_op_id, codigo_canje_id, usada_por)
  values (v_g.id, v_g.location_id, p_miembro, p_integrantes, p_integrantes, v_cfg.valor_credito_crc,
          nullif(v_pos->>'numero_factura', ''), v_pos, v_pos->>'visita', p_op, v_k.id, auth.uid())
  returning id into v_id;
  -- el código queda gastado: no sirve para otro canje ni otra invitación
  update public.club_codigos_canje set invalidado_en = now() where id = v_k.id;
  perform public.club_auditar('invitacion_grupal_usar', 'club_invitacion_usos', v_id, null,
    jsonb_build_object('invitacion', v_g.id, 'negocio', v_g.negocio_id, 'integrantes', p_integrantes, 'pax', v_pax,
                       'valor_credito_crc', v_cfg.valor_credito_crc, 'visita', v_pos->>'visita', 'codigo', v_k.id));
  return jsonb_build_object('uso', v_id, 'integrantes', p_integrantes, 'creditos', p_integrantes,
                            'monto_crc', p_integrantes * v_cfg.valor_credito_crc, 'negocio', v_n.nombre, 'repetido', false);
end;
$$;

-- ── Pública: el encargado genera en su portal el código /k/ para usar la invitación (como «Canjear», sin exigir saldo) ──
create function public.club_invitacion_codigo_generar(p_token text)
returns table (codigo text, vence_en timestamptz, url text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tok   text := lower(btrim(coalesce(p_token, '')));
  v_m     public.club_miembros%rowtype;
  v_neg   uuid;
  v_cod   text;
  v_vence timestamptz := now() + interval '10 minutes';
  i       int;
begin
  if not public.club_web_ok() then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  if v_tok !~ '^[0-9a-f]{64}$' then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  select * into v_m from public.club_miembros m where m.token_portal = v_tok and m.estado = 'activo' for update;
  if not found then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  perform public.club_local(v_m.location_id, true);
  for v_neg in select v.negocio_id from public.club_miembro_negocios v where v.miembro_id = v_m.id and v.rol = 'encargado' and v.hasta is null loop
    perform public._club_invitaciones_materializar(v_neg);
  end loop;
  if not exists (select 1 from public.club_miembro_negocios v join public.club_invitaciones_grupales g on g.negocio_id = v.negocio_id
                  where v.miembro_id = v_m.id and v.rol = 'encargado' and v.hasta is null
                    and public._club_invitacion_estado(g) = 'disponible') then
    raise exception 'No tiene invitaciones disponibles' using errcode = 'P0001';
  end if;
  if (select count(*) from public.club_codigos_canje k where k.miembro_id = v_m.id and k.creado_en > now() - interval '1 hour') >= 5 then
    raise exception 'Demasiados códigos de canje' using errcode = 'P0001';
  end if;
  update public.club_codigos_canje k set invalidado_en = now()
   where k.miembro_id = v_m.id and k.usado_en is null and k.invalidado_en is null;
  for i in 1 .. 5 loop
    v_cod := public.club_gen_codigo(6);
    begin
      insert into public.club_codigos_canje (location_id, miembro_id, codigo_hash, vence_en)
      values (v_m.location_id, v_m.id, public.club_codigo_hash(v_cod), v_vence);
      codigo := v_cod; vence_en := v_vence; url := public.club_url() || '/k/' || v_cod;
      return next; return;
    exception when unique_violation then
      null;   -- choque de hash (muy raro): otro intento
    end;
  end loop;
  raise exception 'No se pudo generar el código' using errcode = 'P0001';
end;
$$;

-- ── Owner: deshacer un uso cargado por error (la invitación vuelve a estar disponible si no venció) ──
create function public.club_invitacion_uso_deshacer(p_uso uuid, p_nota text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_u    public.club_invitacion_usos%rowtype;
  v_nota text := regexp_replace(btrim(coalesce(p_nota, '')), '\s+', ' ', 'g');
begin
  if public.get_my_role() is null or public.get_my_role() <> 'owner' then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if length(v_nota) not between 5 and 300 then
    raise exception 'Escribí por qué se deshace (de 5 a 300 caracteres)' using errcode = 'P0001';
  end if;
  select * into v_u from public.club_invitacion_usos where id = p_uso for update;
  if not found then
    raise exception 'No se encontró ese uso' using errcode = 'P0002';
  end if;
  if v_u.deshecho_en is not null then
    raise exception 'Ese uso ya se deshizo' using errcode = 'P0001';
  end if;
  update public.club_invitacion_usos set deshecho_en = now(), deshecho_por = auth.uid(), deshecho_nota = v_nota where id = p_uso;
  perform public.club_auditar('invitacion_grupal_deshacer', 'club_invitacion_usos', p_uso, null,
    jsonb_build_object('invitacion', v_u.invitacion_id));
end;
$$;

-- ── Pública: el portal del encargado (por el token del portal del miembro; mismo portón que club_portal) ──
-- Una sección por negocio del que es encargado vigente: el mes actual, la meta y las tarjetas del equipo, el equipo
-- (nombre de pila y tarjetas), sus invitaciones y los beneficios recibidos. Sin teléfonos, ids ni datos de clientes.
create function public.club_portal_encargado(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tok text := lower(btrim(coalesce(p_token, '')));
  v_id  uuid;
  v_neg uuid;
  v_mes date := date_trunc('month', (now() at time zone 'America/Costa_Rica')::date)::date;
begin
  if not public.club_web_ok() then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  if v_tok !~ '^[0-9a-f]{64}$' then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  select m.id into v_id from public.club_miembros m where m.token_portal = v_tok and m.estado = 'activo';
  if v_id is null then
    raise exception 'Enlace no válido' using errcode = 'P0001';
  end if;
  for v_neg in select v.negocio_id from public.club_miembro_negocios v where v.miembro_id = v_id and v.rol = 'encargado' and v.hasta is null loop
    perform public._club_invitaciones_materializar(v_neg);
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'negocio', n.nombre, 'rol', v.rol, 'desde', v.desde, 'mes', to_char(v_mes, 'YYYY-MM'),
             'meta', c.equipo_meta_tarjetas, 'tarjetas', public._club_equipo_tarjetas_mes(n.id, v_mes),
             'equipo', public._club_equipo_ranking(n.id, v_mes),
             'invitaciones', coalesce((select jsonb_agg(jsonb_build_object('mes', to_char(g.mes, 'YYYY-MM'), 'estado', public._club_invitacion_estado(g),
                                                                         'vence_en', g.vence_en,
                                                                         'integrantes', (select u.integrantes from public.club_invitacion_usos u
                                                                                          where u.invitacion_id = g.id and u.deshecho_en is null),
                                                                         'usada_en', (select u.usada_en from public.club_invitacion_usos u
                                                                                       where u.invitacion_id = g.id and u.deshecho_en is null))
                                                        order by g.mes desc)
                                         from public.club_invitaciones_grupales g where g.negocio_id = n.id and g.mes >= (v_mes - interval '3 months')::date), '[]'::jsonb),
             'beneficios', coalesce((select jsonb_agg(jsonb_build_object('mes', to_char(b.mes, 'YYYY-MM'), 'puesto', b.puesto,
                                                                       'beneficio', b.beneficio, 'entregado_en', b.entregado_en) order by b.mes desc)
                                       from public.club_negocio_beneficios b
                                      where b.negocio_id = n.id and b.miembro_id = v_id and b.anulado_en is null), '[]'::jsonb))
           order by n.nombre)
      from public.club_miembro_negocios v
      join public.club_negocios n on n.id = v.negocio_id
      join public.club_config c on c.location_id = n.location_id
     where v.miembro_id = v_id and v.rol = 'encargado' and v.hasta is null), '[]'::jsonb);
end;
$$;

-- ── Permisos ─────────────────────────────────────────────────────────────────────────────────
revoke all on function public._club_equipo_tarjetas_mes(uuid, date)                       from public, anon, authenticated;
revoke all on function public._club_encargado_de(uuid)                                    from public, anon, authenticated;
revoke all on function public._club_nombre_pila(text)                                     from public, anon, authenticated;
revoke all on function public._club_invitaciones_materializar(uuid)                       from public, anon, authenticated;
revoke all on function public._club_invitacion_estado(public.club_invitaciones_grupales)  from public, anon, authenticated;
revoke all on function public._club_invitacion_max(uuid)                                  from public, anon, authenticated;
revoke all on function public._club_equipo_ranking(uuid, date)                            from public, anon, authenticated;
revoke all on function public.club_negocio_encargado_candidatos(uuid, text)               from public, anon, authenticated;
revoke all on function public.club_negocio_encargado_asignar(uuid, uuid)                  from public, anon, authenticated;
revoke all on function public.club_negocio_encargado_quitar(uuid)                         from public, anon, authenticated;
revoke all on function public.club_negocio_encargado_ficha(uuid, date)                    from public, anon, authenticated;
revoke all on function public.club_negocio_aviso_encargado(uuid, text, date)              from public, anon, authenticated;
revoke all on function public.club_negocios_top3(date, text)                              from public, anon, authenticated;
revoke all on function public.club_negocio_beneficio_registrar(uuid, date, text, date)    from public, anon, authenticated;
revoke all on function public.club_negocio_beneficio_anular(bigint, text)                 from public, anon, authenticated;
revoke all on function public.club_invitacion_grupal_caja(uuid)                           from public, anon, authenticated;
revoke all on function public.club_invitacion_grupal_usar(uuid, uuid, integer, jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.club_invitacion_codigo_generar(text)                       from public, anon, authenticated;
revoke all on function public.club_invitacion_uso_deshacer(uuid, text)                    from public, anon, authenticated;
revoke all on function public.club_portal_encargado(text)                                 from public, anon, authenticated;
grant execute on function public.club_negocio_encargado_candidatos(uuid, text)            to authenticated;
grant execute on function public.club_negocio_encargado_asignar(uuid, uuid)               to authenticated;
grant execute on function public.club_negocio_encargado_quitar(uuid)                      to authenticated;
grant execute on function public.club_negocio_encargado_ficha(uuid, date)                 to authenticated;
grant execute on function public.club_negocio_aviso_encargado(uuid, text, date)           to authenticated;
grant execute on function public.club_negocios_top3(date, text)                           to authenticated;
grant execute on function public.club_negocio_beneficio_registrar(uuid, date, text, date) to authenticated;
grant execute on function public.club_negocio_beneficio_anular(bigint, text)              to authenticated;
grant execute on function public.club_invitacion_grupal_caja(uuid)                        to authenticated;
grant execute on function public.club_invitacion_grupal_usar(uuid, uuid, integer, jsonb, uuid, text) to authenticated;
grant execute on function public.club_invitacion_codigo_generar(text)                    to anon, authenticated;
grant execute on function public.club_invitacion_uso_deshacer(uuid, text)                 to authenticated;
grant execute on function public.club_portal_encargado(text)                              to anon, authenticated;

commit;
