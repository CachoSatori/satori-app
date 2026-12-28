-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 327 · Personal, PR 1: la ficha interna de cada persona                                   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Spec: Personal v2 (28-dic), PR 1 «Ficha interna».
--
-- Qué crea (todo nuevo, todo con local; nada con local fijo; no siembra personas ni valores de decreto):
--   · per_fichas y per_ficha_empleados: UNA ficha por persona, ligada a una o varias filas de employees (hoy dos roles = dos filas).
--     Cómo le dicen y el puesto principal siguen en employees (los usan propinas y horarios): acá no se repiten.
--   · per_contratos: ingreso, salida y motivo, tipo de relación, avisos al seguro y a la Caja. Uno vigente por persona y local.
--   · per_tarifas: por hora y/o fijo por quincena, con «desde» y opcional por puesto. Solo inserta. La primera rige desde el ingreso.
--   · per_banco: banco, cuenta y titular. Una cuenta nueva queda «por confirmar»; no la confirma quien la cargó, ni nadie la suya.
--   · per_bajas_pedidas: el encargado pide la baja (el último día puede ser futuro: preaviso); la confirma el dueño o el contador. Hasta ese
--     día inclusive la persona sigue activa. Después alguien la cierra con un toque: no hay cron, y mientras no se cierre queda a la vista de los dos.
--   · salarios_minimos: por decreto, puesto y vigencia. Solo inserta. Los carga el contador o el dueño; acá no va ningún valor.
--   · per_cambios: solo inserta. Quién, cuándo, qué y por qué. De los datos personales y del banco guarda QUÉ cambió, nunca el valor.
-- Quién: owner y contador ('todo'); manager de su local ('encargado'): teléfono, emergencia, ingreso, tarifa (solo ver) y pedir una baja. Nombre completo,
-- documento, nacimiento, relación, banco y el rastro, solo owner y contador. Los demás roles y anon, nada.
-- Tablas: RLS sin políticas ni permisos; todo por funciones. El rol nulo (cuenta inactiva o sin perfil) es «no».
-- Ningún error lleva datos de la ficha: todo se revisa antes de escribir y, si algo igual frena en la tabla, sale sin el detalle de Postgres.
-- employees: solo el alta inserta la fila (igual que «+ Agregar» de Admin) y la baja o la vuelta cambian is_active. Nada sensible va ahí.
-- No toca caja (I5), propinas ni sagrados; no reemplaza ninguna función. Sin pg_net.
-- Pendiente para el PR de la quincena: una tarifa con fecha dentro de una quincena aprobada va a pedir un ajuste (hoy no hay quincena).
-- Vuelta atrás: scripts/sql/327_rollback.sql. Pruebas: scripts/sql/327_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda327$
begin
  if to_regprocedure('public.puede_ver_local_estricto(text)') is null or to_regprocedure('public.get_my_role()') is null
     or to_regclass('public.hor_puestos') is null or to_regclass('public.empleado_puestos') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'employees'
                      and column_name = 'location_id' and data_type = 'text') then
    raise exception '327: falta algo de la 244 o la 324. Se para sin tocar nada';
  end if;
  if exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and (relname like 'per\_%' or relname = 'salarios_minimos'))
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'per\_%' or proname like '\_per\_%')) then
    raise exception '327: ya hay tablas o funciones de personal. Se para sin tocar nada';
  end if;
end $guarda327$;

-- ── 1. Tablas ──
create table public.per_fichas (
  id                   uuid        primary key,          -- lo pone el aparato: un alta reenviada no crea otra ficha
  location_id          text        not null references public.locations (id),   -- donde se creó
  nombre_completo      text        check (length(nombre_completo) between 3 and 120),
  documento            text        check (length(documento) between 4 and 40),
  documento_norm       text        generated always as (upper(regexp_replace(documento, '[^0-9A-Za-z]', '', 'g'))) stored,
  documento_vence      date,
  documento_visto_en   date,
  documento_visto_por  uuid,
  nacimiento           date,
  telefono             text        check (length(telefono) between 6 and 25),
  telefono_norm        text        generated always as (right(regexp_replace(telefono, '[^0-9]', '', 'g'), 8)) stored,
  emergencia_nombre    text        check (length(emergencia_nombre) between 2 and 80),
  emergencia_telefono  text        check (length(emergencia_telefono) between 6 and 25),
  consentimiento_version text,                           -- los llena el PR 2 (la persona, en su teléfono)
  consentimiento_en    timestamptz,
  unida_a              uuid        references public.per_fichas (id),            -- era la misma persona: esta ya no se usa
  version              integer     not null default 1,
  por                  uuid,
  en                   timestamptz not null default now(),
  check (unida_a is distinct from id),
  check ((consentimiento_version is null) = (consentimiento_en is null)),
  check (documento is null or length(documento_norm) >= 4)
);
-- dos fichas en uso nunca tienen el mismo documento, ni entrando a la vez
create unique index per_fichas_documento_uq on public.per_fichas (documento_norm) where unida_a is null and documento_norm is not null;
create index per_fichas_telefono_idx on public.per_fichas (telefono_norm) where telefono_norm is not null;

create table public.per_ficha_empleados (
  empleado_id  uuid        primary key references public.employees (id),   -- sin cascade: con ficha no se borra, se desactiva
  ficha_id     uuid        not null references public.per_fichas (id),
  location_id  text        not null references public.locations (id),
  principal    boolean     not null default false,
  por          uuid,
  en           timestamptz not null default now()
);
create unique index per_ficha_empleados_principal_uq on public.per_ficha_empleados (ficha_id) where principal;
create index per_ficha_empleados_ficha_idx on public.per_ficha_empleados (ficha_id);

create table public.per_contratos (
  id               uuid        primary key default gen_random_uuid(),
  ficha_id         uuid        not null references public.per_fichas (id),
  location_id      text        not null references public.locations (id),
  ingreso          date        not null,
  salida           date,
  salida_motivo    text        check (length(salida_motivo) between 3 and 300),
  relacion         text        check (relacion in ('planilla', 'servicios', 'socio')),   -- null = falta que la defina el dueño o el contador
  aviso_seguro_en  date,
  aviso_seguro_por uuid,
  aviso_caja_en    date,
  aviso_caja_por   uuid,
  por              uuid,
  en               timestamptz not null default now(),
  check (salida is null or salida >= ingreso),
  check ((salida is null) = (salida_motivo is null))
);
create unique index per_contratos_vigente_uq on public.per_contratos (ficha_id, location_id) where salida is null;
create index per_contratos_ficha_idx on public.per_contratos (ficha_id, location_id, ingreso desc);
create index per_contratos_local_idx on public.per_contratos (location_id);

create table public.per_tarifas (
  n                  bigint        generated always as identity primary key,   -- con el mismo «desde» vale la última cargada
  ficha_id           uuid          not null references public.per_fichas (id),
  location_id        text          not null references public.locations (id),
  puesto_id          uuid          references public.hor_puestos (id),         -- null = vale para todos sus puestos
  por_hora_crc       numeric(12,2) check (por_hora_crc between 0.01 and 99999999),         -- NaN es «mayor» que todo: así tampoco entra
  fijo_quincenal_crc numeric(12,2) check (fijo_quincenal_crc between 0.01 and 99999999),
  desde              date          not null,
  por                uuid          not null,
  en                 timestamptz   not null default now(),
  check (por_hora_crc is not null or fijo_quincenal_crc is not null)           -- nunca ₡0
);
create index per_tarifas_ficha_idx on public.per_tarifas (ficha_id, location_id, desde desc, n desc);

create table public.per_banco (
  id            uuid        primary key default gen_random_uuid(),
  ficha_id      uuid        not null references public.per_fichas (id),
  location_id   text        not null references public.locations (id),
  banco         text        not null check (length(banco) between 2 and 60),
  cuenta        text        not null check (cuenta ~ '^[0-9A-Z]{5,34}$' and (cuenta !~ '^CR' or cuenta ~ '^CR[0-9]{20}$')),
  titular       text        not null check (length(titular) between 3 and 120),   -- tal cual figura en el banco
  estado        text        not null default 'por_confirmar' check (estado in ('por_confirmar', 'confirmada', 'reemplazada', 'descartada')),
  por           uuid        not null,
  en            timestamptz not null default now(),
  resuelta_por  uuid,
  resuelta_en   timestamptz,
  check ((estado = 'por_confirmar') = (resuelta_en is null))
);
create unique index per_banco_confirmada_uq on public.per_banco (ficha_id) where estado = 'confirmada';
create unique index per_banco_por_confirmar_uq on public.per_banco (ficha_id) where estado = 'por_confirmar';
create index per_banco_ficha_idx on public.per_banco (ficha_id);

create table public.per_bajas_pedidas (
  id             uuid        primary key default gen_random_uuid(),
  ficha_id       uuid        not null references public.per_fichas (id),
  location_id    text        not null references public.locations (id),
  salida         date        not null,                                   -- el último día que trabaja, inclusive
  motivo         text        not null check (length(motivo) between 3 and 300),
  motivo_por     uuid        not null,                                   -- quien escribió ESE motivo: el encargado solo lee los suyos
  -- pedida → programada (confirmada, trabaja hasta ese día) → hecha. Corregir deja la vieja como «corregida» y crea otra: nadie confirma algo que cambió
  estado         text        not null default 'pedida' check (estado in ('pedida', 'programada', 'hecha', 'rechazada', 'retirada', 'corregida')),
  por            uuid        not null,                                   -- quien la pidió (o la dio directo)
  en             timestamptz not null default clock_timestamp(),
  confirmada_por uuid,
  confirmada_en  timestamptz,
  resuelta_por   uuid,                                                   -- quien la cerró, rechazó, retiró o corrigió
  resuelta_en    timestamptz,
  respuesta      text        check (length(respuesta) between 3 and 300),
  check ((estado in ('pedida', 'programada')) = (resuelta_en is null)),
  check (estado not in ('programada', 'hecha') or confirmada_en is not null),
  check (estado <> 'rechazada' or respuesta is not null)
);
create unique index per_bajas_pedidas_una_uq on public.per_bajas_pedidas (ficha_id, location_id) where estado in ('pedida', 'programada');
create index per_bajas_pedidas_ficha_idx on public.per_bajas_pedidas (ficha_id, location_id, en desc);

create table public.salarios_minimos (
  n            bigint            generated always as identity primary key,
  location_id  text              not null references public.locations (id),
  rol          public.user_role  not null,
  decreto      text              not null check (length(decreto) between 3 and 80),
  por_mes_crc  numeric(12,2)     not null check (por_mes_crc between 0.01 and 99999999),
  desde        date              not null,
  por          uuid              not null,
  en           timestamptz       not null default now()
);
create index salarios_minimos_idx on public.salarios_minimos (location_id, rol, desde desc, n desc);

create table public.per_cambios (
  n            bigint      generated always as identity primary key,
  ficha_id     uuid        not null references public.per_fichas (id),
  location_id  text        not null references public.locations (id),
  accion       text        not null check (accion in ('alta', 'datos', 'contrato', 'tarifa', 'banco', 'banco_confirmar', 'banco_descartar', 'confirmar', 'baja', 'baja_pedir', 'baja_confirmar', 'baja_corregir', 'baja_rechazar', 'baja_retirar', 'vuelta', 'unir')),
  detalle      jsonb       not null default '{}',        -- qué cambió; nunca un dato personal ni una cuenta
  motivo       text,
  por          uuid        not null,
  en           timestamptz not null default clock_timestamp()
);
create index per_cambios_ficha_idx on public.per_cambios (ficha_id, n desc);

create function public._per_solo_inserta() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin raise exception '% solo inserta: no se cambia ni se borra', tg_table_name using errcode = '42501'; end $$;

do $rls$ declare t text; begin
  foreach t in array array['per_tarifas', 'salarios_minimos', 'per_cambios'] loop
    execute format('create trigger %I before update or delete on public.%I for each row execute function public._per_solo_inserta()', t || '_solo_inserta', t);
    execute format('revoke all on sequence public.%I from public, anon, authenticated', t || '_n_seq');
  end loop;
  foreach t in array array['per_fichas', 'per_ficha_empleados', 'per_contratos', 'per_tarifas', 'per_banco', 'per_bajas_pedidas', 'salarios_minimos', 'per_cambios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $rls$;

-- ── 2. Ayudantes internos (nadie de la app los ejecuta) ──
create function public._per_hoy() returns date language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'America/Costa_Rica')::date $$;

-- 'todo' (owner, contador) · 'encargado' (manager de su local) · null = nada, también sin rol o sin local
create function public._per_acceso(p_local text) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when public.puede_ver_local_estricto(p_local) is not true then null
              when r in ('owner', 'contador') then 'todo' when r = 'manager' then 'encargado' end
    from (select (select public.get_my_role())::text as r) x $$;

-- ¿Es asunto del encargado de este local? Tiene contrato vigente acá, o se fue y no trabaja en ningún otro.
create function public._per_de_aca(p_ficha uuid, p_local text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(bool_or(c.location_id = p_local and c.salida is null) or (bool_or(c.location_id = p_local) and not bool_or(c.salida is null)), false)
    from public.per_contratos c where c.ficha_id = p_ficha $$;

-- Lo que esta sesión puede de ESTA ficha en ESTE local: la ficha tiene que ser del local
create function public._per_acceso_ficha(p_ficha uuid, p_local text) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case
      when a is null or not exists (select 1 from public.per_fichas f where f.id = p_ficha and f.unida_a is null) then null
      when not exists (select 1 from public.per_contratos c where c.ficha_id = p_ficha and c.location_id = p_local) then null
      when a = 'encargado' and not public._per_de_aca(p_ficha, p_local) then null
      else a end
    from (select public._per_acceso(p_local) as a) x $$;

-- Portón de toda escritura. Se escribe de a uno (son milisegundos): dos altas a la vez del mismo documento o teléfono se ven entre sí.
create function public._per_porton(p_local text, p_ficha uuid, p_solo_todo boolean) returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v text;
begin
  perform pg_advisory_xact_lock(hashtextextended('per-escribir', 0));
  v := case when p_ficha is null then public._per_acceso(p_local) else public._per_acceso_ficha(p_ficha, p_local) end;
  if v is null then raise exception 'sin acceso al personal de este local' using errcode = '42501'; end if;
  if p_solo_todo is not false and v is distinct from 'todo' then raise exception 'esto lo hace el dueño o el contador' using errcode = '42501'; end if;
  if not exists (select 1 from public.locations where id = p_local and is_active) then raise exception 'el local no está activo' using errcode = '22023'; end if;
  return v;
end $$;

create function public._per_anotar(p_ficha uuid, p_local text, p_accion text, p_detalle jsonb, p_motivo text default null) returns void
language sql volatile security definer set search_path = public, pg_temp as $$
  insert into public.per_cambios (ficha_id, location_id, accion, detalle, motivo, por) values (p_ficha, p_local, p_accion, coalesce(p_detalle, '{}'), p_motivo, auth.uid()) $$;

-- Los datos de una ficha, revisados ANTES de escribir: si los frenara la tabla, el error de Postgres traería la fila entera en su detalle
create function public._per_revisar(f public.per_fichas) returns void language plpgsql stable set search_path = public, pg_temp as $$
begin
  if length(f.telefono) not between 6 and 25 or length(regexp_replace(f.telefono, '[^0-9]', '', 'g')) < 6 then raise exception 'revisá el teléfono: le faltan números' using errcode = '22023'; end if;
  if length(f.emergencia_nombre) not between 2 and 80 then raise exception 'escribí el nombre del contacto de emergencia' using errcode = '22023'; end if;
  if length(f.emergencia_telefono) not between 6 and 25 or length(regexp_replace(f.emergencia_telefono, '[^0-9]', '', 'g')) < 6 then raise exception 'revisá el teléfono del contacto de emergencia: le faltan números' using errcode = '22023'; end if;
  if length(f.nombre_completo) not between 3 and 120 then raise exception 'revisá el nombre completo' using errcode = '22023'; end if;
  if length(f.documento) not between 4 and 40 or length(regexp_replace(f.documento, '[^0-9A-Za-z]', '', 'g')) < 4 then raise exception 'revisá el documento' using errcode = '22023'; end if;
  if f.nacimiento not between date '1920-01-01' and public._per_hoy() - 365 * 14 then raise exception 'revisá la fecha de nacimiento' using errcode = '22023'; end if;
end $$;

create function public._per_nombre(p_ficha uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select e.full_name from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = p_ficha and x.principal $$;

-- ¿La ficha es de quien pregunta? (su cuenta está vinculada a una de sus filas de employees)
create function public._per_es_mia(p_ficha uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = p_ficha and e.profile_id = auth.uid()) $$;

-- ¿Esta fila de Empleados es de quien pregunta? La suya, o una que ya está en su ficha
create function public._per_fila_es_mia(p_empleado uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.employees e where e.id = p_empleado and e.profile_id = auth.uid())
      or exists (select 1 from public.per_ficha_empleados x where x.empleado_id = p_empleado and public._per_es_mia(x.ficha_id)) $$;

-- LA REGLA SOBRE UNO MISMO, para toda función que toca una baja o un estado activo y con cualquier rol. En la propia ficha una persona solo puede
-- pedir su baja, y retirar ese pedido mientras nadie más lo tocó (sigue «pedida» y es suya: si otro la confirma o la corrige deja de estarlo).
-- Confirmar, corregir, anular, rechazar, cerrar, darla directo, volver, juntarse o abrirse otra ficha lo hace otra persona. Se llama apenas pasa el
-- portón, antes de mirar ningún estado, y contesta siempre lo mismo: no cuenta si hay una baja. Sin cuenta vinculada no hay «propia ficha».
-- Al encargado no se le abre el pedido de la suya: el «ya hay una» le contaría una baja que no tiene que ver. La carga el dueño o el contador.
create function public._per_sobre_si(p_que text, p_ficha uuid, p_empleado uuid default null, p_pedido uuid default null) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public._per_es_mia(p_ficha) or public._per_fila_es_mia(p_empleado) then
    if p_que = 'pedir' and (select public.get_my_role())::text in ('owner', 'contador') then return; end if;
    if p_que = 'retirar' and exists (select 1 from public.per_bajas_pedidas b where b.id = p_pedido and b.ficha_id = p_ficha and b.estado = 'pedida' and b.por = auth.uid()) then return; end if;
    if p_que = 'abrir' and not exists (select 1 from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where e.profile_id = auth.uid()) then return; end if;   -- la primera: no estaba de baja
    raise exception 'en tu propia ficha esto lo hace otra persona' using errcode = '42501';
  end if;
end $$;

-- De quien ya no trabaja en ningún local, ¿puede entrar a la app? 'si' · 'no' (su cuenta está deshabilitada) · 'no_se' (ninguna cuenta vinculada).
-- null = todavía trabaja. Solo avisa: el acceso se corta en Admin → Usuarios
create function public._per_acceso_app(p_ficha uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when exists (select 1 from public.per_contratos c where c.ficha_id = p_ficha and c.salida is null) then null
              when bool_or(p.is_active) then 'si' when count(p.id) > 0 then 'no' else 'no_se' end
    from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id left join public.profiles p on p.id = e.profile_id where x.ficha_id = p_ficha $$;

-- La tarifa que rige un día: la última con «desde» hasta ese día; la del puesto gana a la general. Si el ingreso se corrigió para atrás,
-- esos días usan la primera que hubo: nunca ₡0. Sin tarifa, o fuera del contrato, no devuelve nada (no es cero).
create function public._per_tarifa_en(p_ficha uuid, p_local text, p_dia date, p_puesto uuid default null) returns setof public.per_tarifas
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from public.per_contratos c where c.ficha_id = p_ficha and c.location_id = p_local and p_dia between c.ingreso and coalesce(c.salida, 'infinity')) then return; end if;
  return query select t.* from public.per_tarifas t where t.ficha_id = p_ficha and t.location_id = p_local and (t.puesto_id is null or t.puesto_id = p_puesto) and t.desde <= p_dia
                order by (t.puesto_id is not null) desc, t.desde desc, t.n desc limit 1;
  if not found then
    return query select t.* from public.per_tarifas t where t.ficha_id = p_ficha and t.location_id = p_local and (t.puesto_id is null or t.puesto_id = p_puesto)
                  order by t.desde, (t.puesto_id is not null) desc, t.n desc limit 1;
  end if;
end $$;

-- ¿Ya hay otra ficha con ese documento o teléfono? El encargado solo sabe de quién es si puede ver esa ficha.
create function public._per_misma(p_local text, p_menos uuid, p_documento text, p_telefono text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('por', q.por, 'ficha', case when q.ve then q.id end, 'nombre', case when q.ve then public._per_nombre(q.id) end,
                            'activa', case when q.ve then exists (select 1 from public.per_contratos c where c.ficha_id = q.id and c.location_id = p_local and c.salida is null) end)
    from (select f.id, x.por, public._per_acceso_ficha(f.id, p_local) is not null as ve
            from (select upper(regexp_replace(p_documento, '[^0-9A-Za-z]', '', 'g')) as d, regexp_replace(p_telefono, '[^0-9]', '', 'g') as t) n
            cross join public.per_fichas f
            cross join lateral (select case when f.documento_norm = n.d then 'documento' when length(n.t) >= 6 and f.telefono_norm = right(n.t, 8) then 'telefono' end as por) x
           where f.unida_a is null and f.id is distinct from p_menos and x.por is not null
           order by x.por, f.en limit 1) q $$;

-- p_todo = la pide el dueño o el contador. Al encargado, de su propia ficha, no se le dice nada de una baja.
-- Lo que falta de una ficha en el local. Nunca impide trabajar: solo se muestra. De baja, lo único que se avisa es que la activaron en Admin sin
-- pasar por acá: figura trabajando y no tiene ingreso.
create function public._per_faltan(p_ficha uuid, p_local text, p_todo boolean) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(x.que order by x.i), '{}') from public.per_fichas f
    cross join lateral (select k.* from public.per_contratos k where k.ficha_id = f.id and k.location_id = p_local order by k.salida is null desc, k.ingreso desc limit 1) c
    cross join lateral (select exists (select 1 from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = f.id and e.is_active and e.location_id = p_local) as si) act
    left join lateral (select bool_or(b.estado = 'confirmada') as si, bool_or(b.estado = 'por_confirmar') as espera from public.per_banco b where b.ficha_id = f.id) b on p_todo
    cross join lateral (values
      (1, 'inactiva', p_todo and not act.si),
      (2, 'banco_confirmar', p_todo and b.espera is true),
      (3, 'relacion', p_todo and c.relacion is null),
      (4, 'tarifa', p_todo and not exists (select 1 from public.per_tarifas t where t.ficha_id = f.id and t.location_id = p_local and t.en >= c.en)),
      (5, 'banco', p_todo and b.si is not true and b.espera is not true),
      (6, 'nombre', p_todo and f.nombre_completo is null),
      (7, 'documento', p_todo and f.documento is null),
      (8, 'documento_vencido', p_todo and f.documento_vence < public._per_hoy()),
      (9, 'documento_visto', p_todo and f.documento is not null and f.documento_visto_en is null),
      (10, 'nacimiento', p_todo and f.nacimiento is null),
      (11, 'aviso_seguro', p_todo and c.relacion = 'planilla' and c.aviso_seguro_en is null),
      (12, 'aviso_caja', p_todo and c.relacion = 'planilla' and c.aviso_caja_en is null),
      (13, 'telefono', f.telefono is null),
      (14, 'emergencia', f.emergencia_nombre is null or f.emergencia_telefono is null),
      -- pasó el último día y nadie la cerró: lo ven el dueño, el contador y el encargado
      (-1, 'baja_vencida', (p_todo or not public._per_es_mia(f.id)) and exists (select 1 from public.per_bajas_pedidas x where x.ficha_id = f.id and x.location_id = p_local and x.estado = 'programada' and x.salida < public._per_hoy())),
      (0, 'baja_pedida', p_todo and exists (select 1 from public.per_bajas_pedidas x where x.ficha_id = f.id and x.location_id = p_local and x.estado = 'pedida')),
      (15, 'reactivada', act.si)) x(i, que, falta)
   where f.id = p_ficha and x.falta and (x.que = 'reactivada') = (c.salida is not null) $$;

-- ── 3. Leer ──
-- El equipo del local: con ficha y sin ficha (los que ya estaban en Empleados), activos y de baja. Nada sensible.
create function public.per_lista(p_local text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_acc text := public._per_acceso(p_local);
begin
  if v_acc is null then raise exception 'sin acceso al personal de este local' using errcode = '42501'; end if;
  return jsonb_build_object('local', p_local, 'acceso', v_acc, 'hoy', public._per_hoy(), 'personas', coalesce((
    select jsonb_agg(p order by p->>'nombre', p->>'empleado') from (
      select jsonb_build_object('ficha', f.ficha_id, 'es_mia', public._per_es_mia(f.ficha_id), 'empleado', e.id, 'nombre', e.full_name, 'rol', e.role,
               'roles', (select jsonb_agg(distinct e2.role) from public.per_ficha_empleados x2 join public.employees e2 on e2.id = x2.empleado_id where x2.ficha_id = f.ficha_id and (e2.is_active or e2.id = e.id)),
               'activa', c.salida is null, 'acceso_app', case when v_acc = 'todo' and c.salida is not null then public._per_acceso_app(f.ficha_id) end, -- sin el motivo; y al encargado, nada de la suya
               'baja', (select jsonb_build_object('id', b.id, 'estado', b.estado, 'salida', b.salida) from public.per_bajas_pedidas b where b.ficha_id = f.ficha_id and b.location_id = p_local and b.estado in ('pedida', 'programada')
                           and (v_acc = 'todo' or not public._per_es_mia(f.ficha_id))), 'ingreso', c.ingreso, 'salida', c.salida, 'faltan', to_jsonb(public._per_faltan(f.ficha_id, p_local, v_acc = 'todo'))) as p
        from (select distinct ficha_id from public.per_contratos where location_id = p_local) f
        join public.per_ficha_empleados x on x.ficha_id = f.ficha_id and x.principal
        join public.employees e on e.id = x.empleado_id
        cross join lateral (select k.ingreso, k.salida from public.per_contratos k where k.ficha_id = f.ficha_id and k.location_id = p_local order by k.salida is null desc, k.ingreso desc limit 1) c
       where v_acc = 'todo' or public._per_de_aca(f.ficha_id, p_local)   -- rol y local ya se miraron una vez, arriba
      union all
      select jsonb_build_object('ficha', null, 'es_mia', public._per_fila_es_mia(e.id), 'empleado', e.id, 'nombre', e.full_name, 'rol', e.role, 'roles', jsonb_build_array(e.role),
               'activa', e.is_active, 'acceso_app', null, 'baja', null, 'ingreso', null, 'salida', null, 'faltan', case when e.is_active then '["ficha"]'::jsonb else '[]'::jsonb end)
        from public.employees e where e.location_id = p_local and not exists (select 1 from public.per_ficha_empleados x where x.empleado_id = e.id)) q), '[]'::jsonb));
end $$;

create function public.per_ficha(p_ficha uuid, p_local text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_acc text := public._per_acceso_ficha(p_ficha, p_local); f public.per_fichas; v_rol public.user_role; v jsonb; v_locales text[] := public.mis_locales_estricto(); v_mia boolean := public._per_es_mia(p_ficha);
begin
  if v_acc is null then raise exception 'sin acceso a esta ficha' using errcode = '42501'; end if;
  select * into f from public.per_fichas where id = p_ficha;
  select e.role into v_rol from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = p_ficha and x.principal;
  v := jsonb_build_object('id', f.id, 'local', p_local, 'acceso', v_acc, 'version', f.version, 'hoy', public._per_hoy(), 'nombre', public._per_nombre(p_ficha), 'rol', v_rol, 'es_mia', v_mia,
    'faltan', to_jsonb(public._per_faltan(p_ficha, p_local, v_acc = 'todo')),
    'empleados', (select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.full_name, 'rol', e.role, 'activo', e.is_active, 'principal', x.principal) order by x.principal desc, e.full_name, e.id)
                    from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = p_ficha and (v_acc = 'todo' or e.location_id = p_local or x.principal)),
    'puestos', coalesce((select jsonb_agg(distinct jsonb_build_object('id', p.id, 'nombre', p.nombre)) from public.per_ficha_empleados x join public.empleado_puestos ep on ep.empleado_id = x.empleado_id
                           join public.hor_puestos p on p.id = ep.puesto_id where x.ficha_id = p_ficha and p.location_id = p_local and p.activo), '[]'::jsonb),
    'telefono', f.telefono, 'emergencia_nombre', f.emergencia_nombre, 'emergencia_telefono', f.emergencia_telefono,
    'contratos', (select jsonb_agg(jsonb_build_object('ingreso', c.ingreso, 'salida', c.salida)
                    || case when v_acc = 'todo' then jsonb_build_object('salida_motivo', c.salida_motivo, 'relacion', c.relacion, 'aviso_seguro_en', c.aviso_seguro_en, 'aviso_caja_en', c.aviso_caja_en) else '{}'::jsonb end
                    order by c.salida is null desc, c.ingreso desc) from public.per_contratos c where c.ficha_id = p_ficha and c.location_id = p_local),
    'tarifas', coalesce((select jsonb_agg(jsonb_build_object('n', t.n, 'por_hora', t.por_hora_crc, 'fijo', t.fijo_quincenal_crc, 'desde', t.desde, 'puesto', (select nombre from public.hor_puestos where id = t.puesto_id),
                    'rige', t.n in (select r.n from public._per_tarifa_en(p_ficha, p_local, public._per_hoy(), t.puesto_id) r), 'por', (select full_name from public.profiles where id = t.por), 'en', t.en) order by t.desde desc, t.n desc)
                    from public.per_tarifas t where t.ficha_id = p_ficha and t.location_id = p_local), '[]'::jsonb),
    -- la baja viva, o la última que se rechazó en este contrato. El dueño y el contador, todo. El encargado: de su propia ficha, nada; de otra, la
    -- que pidió él, con el motivo solo si lo escribió él; si no la pidió, solo la fecha
    'baja', (select case
                when b.estado not in ('pedida', 'programada', 'rechazada') or (v_acc <> 'todo' and v_mia) then null
                when v_acc = 'todo' or b.por = auth.uid() then jsonb_build_object('id', b.id, 'estado', b.estado, 'salida', b.salida, 'motivo', case when v_acc = 'todo' or b.motivo_por = auth.uid() then b.motivo end,
                  'mia', b.por = auth.uid(), 'por', (select full_name from public.profiles where id = b.por), 'en', b.en, 'confirmada_por', (select full_name from public.profiles where id = b.confirmada_por),
                  'respuesta', b.respuesta, 'resuelta_por', (select full_name from public.profiles where id = b.resuelta_por), 'resuelta_en', b.resuelta_en)
                when b.estado <> 'rechazada' then jsonb_build_object('id', b.id, 'estado', b.estado, 'salida', b.salida, 'mia', false) end
               from public.per_bajas_pedidas b join public.per_contratos c on c.ficha_id = b.ficha_id and c.location_id = b.location_id and c.salida is null and b.en >= c.en
              where b.ficha_id = p_ficha and b.location_id = p_local order by b.estado in ('pedida', 'programada') desc, b.en desc limit 1),
    'minimo', (select jsonb_build_object('por_mes', m.por_mes_crc, 'decreto', m.decreto, 'desde', m.desde) from public.salarios_minimos m
                where m.location_id = p_local and m.rol = v_rol and m.desde <= public._per_hoy() order by m.desde desc, m.n desc limit 1));
  if v_acc is distinct from 'todo' then return v; end if;
  return v || jsonb_build_object(
    'acceso_app', public._per_acceso_app(p_ficha),
    'nombre_completo', f.nombre_completo, 'documento', f.documento, 'documento_vence', f.documento_vence, 'nacimiento', f.nacimiento, 'documento_visto_en', f.documento_visto_en,
    'consentimiento_version', f.consentimiento_version, 'consentimiento_en', f.consentimiento_en,
    'banco', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'banco', b.banco, 'cuenta', b.cuenta, 'titular', b.titular, 'estado', b.estado, 'la_cargue', b.por = auth.uid(), 'por', (select full_name from public.profiles where id = b.por), 'en', b.en)
                order by b.estado = 'por_confirmar' desc) from public.per_banco b where b.ficha_id = p_ficha and b.estado in ('por_confirmar', 'confirmada')), '[]'::jsonb),
    -- las otras filas de Empleados que se le pueden sumar: de este local, o de otro si allá ya tiene ficha
    'sumables', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.full_name, 'rol', e.role, 'activo', e.is_active, 'otro_local', case when e.location_id <> p_local then e.location_id end)
                 order by e.is_active desc, e.full_name, e.id) from public.employees e left join public.per_ficha_empleados x on x.empleado_id = e.id
                 where x.ficha_id is distinct from p_ficha and not v_mia and not public._per_fila_es_mia(e.id) and (e.location_id = p_local or (x.ficha_id is not null and e.location_id = any (v_locales)))), '[]'::jsonb),
    'cambios', coalesce((select jsonb_agg(jsonb_build_object('accion', q.accion, 'detalle', q.detalle, 'motivo', q.motivo, 'por', (select full_name from public.profiles where id = q.por), 'en', q.en) order by q.n desc)
                 from (select * from public.per_cambios where ficha_id = p_ficha order by n desc limit 50) q), '[]'::jsonb));
end $$;

-- ── 4. Alta ──
-- p_empleado = alguien que ya está en Empleados y todavía no tiene ficha; null = persona nueva. Si el documento o el teléfono ya están en
-- otra ficha NO crea nada y contesta {"misma": …}: con el documento no se puede seguir; con el teléfono sí, con p_otra_persona.
create function public.per_alta(p_local text, p_ficha uuid, p_nombre text, p_rol text, p_ingreso date, p_empleado uuid default null, p_telefono text default null, p_documento text default null,
                                p_por_hora numeric default null, p_fijo numeric default null, p_otra_persona boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_acc text; v_misma jsonb; v_emp uuid := p_empleado; v_tel text := nullif(btrim(p_telefono), ''); v_doc text := nullif(btrim(p_documento), ''); n public.per_fichas;
begin
  v_acc := public._per_porton(p_local, null, false);
  if v_acc is distinct from 'todo' and (v_doc is not null or p_por_hora is not null or p_fijo is not null) then
    raise exception 'el documento y la tarifa los carga el dueño o el contador' using errcode = '42501';
  end if;
  if p_ficha is null then raise exception 'falta el id de la ficha' using errcode = '22023'; end if;
  if exists (select 1 from public.per_fichas where id = p_ficha and por = auth.uid()) then return public.per_ficha(p_ficha, p_local); end if;   -- reenvío
  perform public._per_sobre_si('abrir', null, p_empleado);
  if exists (select 1 from public.per_fichas where id = p_ficha) then raise exception 'cerrá y volvé a empezar el alta' using errcode = '22023'; end if;
  n.telefono := v_tel; n.documento := v_doc; perform public._per_revisar(n);
  if p_ingreso is null or p_ingreso not between date '1990-01-01' and public._per_hoy() + 90 then raise exception 'revisá desde cuándo trabaja' using errcode = '22023'; end if;
  if v_emp is null then
    if length(coalesce(btrim(p_nombre), '')) not between 2 and 60 then raise exception 'escribí cómo le dicen' using errcode = '22023'; end if;
    if p_rol is null or p_rol not in ('salonero', 'barman', 'barback', 'runner', 'cocina', 'cajero', 'manager') then raise exception 'elegí el puesto' using errcode = '22023'; end if;
  elsif not exists (select 1 from public.employees e where e.id = v_emp and e.location_id = p_local and e.is_active) then
    raise exception 'esa persona no está activa en este local' using errcode = '22023';
  elsif exists (select 1 from public.per_ficha_empleados where empleado_id = v_emp) then
    raise exception 'esa persona ya tiene ficha' using errcode = 'P0001', detail = 'ya_tiene';
  end if;
  v_misma := public._per_misma(p_local, null, v_doc, v_tel);
  if v_misma is not null and (v_misma->>'por' = 'documento' or p_otra_persona is not true) then return jsonb_build_object('misma', v_misma); end if;

  if v_emp is null then
    insert into public.employees (full_name, role, location_id) values (upper(btrim(p_nombre)), p_rol::public.user_role, p_local) returning id into v_emp;
  end if;
  insert into public.per_fichas (id, location_id, telefono, documento, por) values (p_ficha, p_local, v_tel, v_doc, auth.uid());
  insert into public.per_ficha_empleados (empleado_id, ficha_id, location_id, principal, por) values (v_emp, p_ficha, p_local, true, auth.uid());
  insert into public.per_contratos (ficha_id, location_id, ingreso, por) values (p_ficha, p_local, p_ingreso, auth.uid());
  perform public._per_anotar(p_ficha, p_local, 'alta', jsonb_build_object('ingreso', p_ingreso, 'ya_estaba', p_empleado is not null, 'mismo_telefono', v_misma is not null));
  if p_por_hora is not null or p_fijo is not null then return public.per_tarifa_guardar(p_ficha, p_local, 1, p_por_hora, p_fijo); end if;
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 5. Datos: p_datos trae solo lo que cambia. El encargado, nada más que teléfono y contacto de emergencia ──
create function public.per_datos_guardar(p_ficha uuid, p_local text, p_version integer, p_datos jsonb, p_otra_persona boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_acc text; f public.per_fichas; n public.per_fichas; v_misma jsonb; v_que text[];
begin
  v_acc := public._per_porton(p_local, p_ficha, false);
  if p_datos is null or jsonb_typeof(p_datos) <> 'object' or p_datos = '{}'::jsonb then raise exception 'faltan los datos' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_object_keys(p_datos) k where k not in ('telefono', 'emergencia_nombre', 'emergencia_telefono', 'nombre_completo', 'documento', 'documento_vence', 'nacimiento')) then
    raise exception 'hay un dato que la ficha no lleva' using errcode = '22023';
  end if;
  if v_acc is distinct from 'todo' and exists (select 1 from jsonb_object_keys(p_datos) k where k not in ('telefono', 'emergencia_nombre', 'emergencia_telefono')) then
    raise exception 'esos datos los carga el dueño o el contador' using errcode = '42501';
  end if;
  select * into f from public.per_fichas where id = p_ficha for update;
  if f.version is distinct from p_version then raise exception 'otra persona cambió esta ficha: volvé a abrirla' using errcode = 'P0001', detail = 'cambio'; end if;
  n := f;
  if p_datos ? 'telefono' then n.telefono := nullif(btrim(p_datos->>'telefono'), ''); end if;
  if p_datos ? 'emergencia_nombre' then n.emergencia_nombre := nullif(btrim(p_datos->>'emergencia_nombre'), ''); end if;
  if p_datos ? 'emergencia_telefono' then n.emergencia_telefono := nullif(btrim(p_datos->>'emergencia_telefono'), ''); end if;
  if p_datos ? 'nombre_completo' then n.nombre_completo := nullif(btrim(p_datos->>'nombre_completo'), ''); end if;
  if p_datos ? 'documento' then n.documento := nullif(btrim(p_datos->>'documento'), ''); end if;
  if p_datos ? 'documento_vence' then n.documento_vence := nullif(p_datos->>'documento_vence', '')::date; end if;
  if p_datos ? 'nacimiento' then n.nacimiento := nullif(p_datos->>'nacimiento', '')::date; end if;
  perform public._per_revisar(n);
  v_misma := public._per_misma(p_local, p_ficha, case when n.documento is distinct from f.documento then n.documento end, case when n.telefono is distinct from f.telefono then n.telefono end);
  if v_misma is not null and (v_misma->>'por' = 'documento' or p_otra_persona is not true) then return jsonb_build_object('misma', v_misma); end if;
  select array_agg(q.k order by q.k) into v_que from (values ('telefono', n.telefono is distinct from f.telefono), ('emergencia', (n.emergencia_nombre, n.emergencia_telefono) is distinct from (f.emergencia_nombre, f.emergencia_telefono)),
    ('nombre', n.nombre_completo is distinct from f.nombre_completo), ('documento', (n.documento, n.documento_vence) is distinct from (f.documento, f.documento_vence)), ('nacimiento', n.nacimiento is distinct from f.nacimiento)) q(k, si) where q.si;
  if v_que is null then return public.per_ficha(p_ficha, p_local); end if;
  update public.per_fichas set telefono = n.telefono, emergencia_nombre = n.emergencia_nombre, emergencia_telefono = n.emergencia_telefono, nombre_completo = n.nombre_completo,
         documento = n.documento, documento_vence = n.documento_vence, nacimiento = n.nacimiento, version = version + 1,
         -- otro documento, u otro vencimiento: hay que volver a verlo
         documento_visto_en = case when 'documento' = any (v_que) then null else documento_visto_en end, documento_visto_por = case when 'documento' = any (v_que) then null else documento_visto_por end
   where id = p_ficha;
  perform public._per_anotar(p_ficha, p_local, 'datos', jsonb_build_object('que', to_jsonb(v_que)));
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 6. Contrato: ingreso y tipo de relación. Corregir lo que ya estaba pide el porqué ──
create function public.per_contrato_guardar(p_ficha uuid, p_local text, p_version integer, p_ingreso date, p_relacion text, p_motivo text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.per_contratos; v_motivo text := nullif(btrim(p_motivo), '');
begin
  perform public._per_porton(p_local, p_ficha, true);
  if (select version from public.per_fichas where id = p_ficha) is distinct from p_version then raise exception 'otra persona cambió esta ficha: volvé a abrirla' using errcode = 'P0001', detail = 'cambio'; end if;
  select * into c from public.per_contratos where ficha_id = p_ficha and location_id = p_local and salida is null for update;
  if not found then raise exception 'esta persona está de baja' using errcode = 'P0001', detail = 'de_baja'; end if;
  if p_relacion is not null and p_relacion not in ('planilla', 'servicios', 'socio') or (p_relacion is null and c.relacion is not null) then raise exception 'elegí el tipo de relación' using errcode = '22023'; end if;
  if p_ingreso is null or p_ingreso not between date '1990-01-01' and public._per_hoy() + 90
     or exists (select 1 from public.per_contratos x where x.ficha_id = p_ficha and x.location_id = p_local and x.salida >= p_ingreso) then
    raise exception 'revisá la fecha de ingreso' using errcode = '22023';
  end if;
  if exists (select 1 from public.per_bajas_pedidas b where b.ficha_id = p_ficha and b.location_id = p_local and b.estado in ('pedida', 'programada') and b.salida < p_ingreso) then
    raise exception 'el ingreso no puede ser después del último día de su baja: corregí primero la baja' using errcode = '22023';
  end if;
  if (p_ingreso, p_relacion) is not distinct from (c.ingreso, c.relacion) then return public.per_ficha(p_ficha, p_local); end if;
  if (p_ingreso <> c.ingreso or c.relacion is not null) and (v_motivo is null or length(v_motivo) not between 3 and 300) then
    raise exception 'escribí por qué cambia' using errcode = 'P0001', detail = 'falta_motivo';
  end if;
  update public.per_contratos set ingreso = p_ingreso, relacion = p_relacion where id = c.id;
  update public.per_fichas set version = version + 1 where id = p_ficha;
  perform public._per_anotar(p_ficha, p_local, 'contrato', jsonb_build_object('antes', jsonb_build_object('ingreso', c.ingreso, 'relacion', c.relacion), 'despues', jsonb_build_object('ingreso', p_ingreso, 'relacion', p_relacion)), v_motivo);
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 7. Tarifa: siempre una fila nueva. La primera de la persona rige desde el ingreso, diga lo que diga p_desde ──
create function public.per_tarifa_guardar(p_ficha uuid, p_local text, p_version integer, p_por_hora numeric, p_fijo numeric, p_desde date default null, p_puesto uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.per_contratos; v_desde date := p_desde;
begin
  perform public._per_porton(p_local, p_ficha, true);
  select * into c from public.per_contratos where ficha_id = p_ficha and location_id = p_local and salida is null;
  if not found then raise exception 'esta persona está de baja' using errcode = 'P0001', detail = 'de_baja'; end if;
  if (select version from public.per_fichas where id = p_ficha) is distinct from p_version then raise exception 'otra persona cambió esta ficha: volvé a abrirla' using errcode = 'P0001', detail = 'cambio'; end if;
  if coalesce(p_por_hora, p_fijo) is null or p_por_hora not between 0.01 and 99999999 or p_fijo not between 0.01 and 99999999 then raise exception 'revisá el monto: tiene que ser mayor que cero' using errcode = '22023'; end if;
  if p_puesto is not null and not exists (select 1 from public.per_tarifas where ficha_id = p_ficha and location_id = p_local and puesto_id is null) then
    raise exception 'primero cargá la tarifa que vale para todos sus puestos' using errcode = '22023';
  end if;
  if p_puesto is not null and not exists (select 1 from public.hor_puestos where id = p_puesto and location_id = p_local and activo) then raise exception 'ese puesto no es de este local' using errcode = '22023'; end if;
  if not exists (select 1 from public.per_tarifas where ficha_id = p_ficha and location_id = p_local) then v_desde := c.ingreso; end if;
  if v_desde is null or v_desde < c.ingreso or v_desde > greatest(public._per_hoy(), c.ingreso) + 366 then raise exception 'revisá desde cuándo rige: no puede ser antes del ingreso' using errcode = '22023'; end if;
  insert into public.per_tarifas (ficha_id, location_id, puesto_id, por_hora_crc, fijo_quincenal_crc, desde, por) values (p_ficha, p_local, p_puesto, p_por_hora, p_fijo, v_desde, auth.uid());
  update public.per_fichas set version = version + 1 where id = p_ficha;
  perform public._per_anotar(p_ficha, p_local, 'tarifa', jsonb_build_object('desde', v_desde));
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 8. Banco: la confirma siempre una persona distinta de la que la cargó, y nadie la suya. Lo nuevo espera; mientras tanto vale la cuenta confirmada que ya estaba ──
create function public.per_banco_guardar(p_ficha uuid, p_local text, p_banco text, p_cuenta text, p_titular text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_cuenta text := upper(regexp_replace(coalesce(p_cuenta, ''), '[\s.-]', '', 'g')); v_banco text := btrim(coalesce(p_banco, '')); v_tit text := btrim(coalesce(p_titular, ''));
begin
  perform public._per_porton(p_local, p_ficha, true);
  if length(v_banco) not between 2 and 60 or length(v_tit) not between 3 and 120 then raise exception 'faltan el banco o el titular' using errcode = '22023'; end if;
  if v_cuenta !~ '^[0-9A-Z]{5,34}$' or (v_cuenta ~ '^CR' and v_cuenta !~ '^CR[0-9]{20}$') then raise exception 'revisá el número de cuenta: el IBAN lleva CR y 20 números' using errcode = '22023'; end if;
  if exists (select 1 from public.per_banco where ficha_id = p_ficha and estado in ('confirmada', 'por_confirmar') and (banco, cuenta, titular) = (v_banco, v_cuenta, v_tit)) then
    raise exception 'esa cuenta ya está cargada' using errcode = 'P0001', detail = 'igual';
  end if;
  update public.per_banco set estado = 'reemplazada', resuelta_por = auth.uid(), resuelta_en = now() where ficha_id = p_ficha and estado = 'por_confirmar';
  insert into public.per_banco (ficha_id, location_id, banco, cuenta, titular, por) values (p_ficha, p_local, v_banco, v_cuenta, v_tit, auth.uid());
  perform public._per_anotar(p_ficha, p_local, 'banco', null);
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- p_cuenta = la que se vio en pantalla: si mientras tanto cargaron otra, no se confirma a ciegas
create function public.per_banco_confirmar(p_ficha uuid, p_local text, p_cuenta uuid, p_vale boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._per_porton(p_local, p_ficha, true);
  if p_vale is null then raise exception 'falta decir si la cuenta vale' using errcode = '22023'; end if;
  if p_vale and exists (select 1 from public.per_banco where id = p_cuenta and por = auth.uid()) then raise exception 'la cuenta la confirma otra persona, no quien la cargó' using errcode = '42501'; end if;
  if p_vale and public._per_es_mia(p_ficha) then raise exception 'nadie confirma su propia cuenta: la tiene que confirmar otra persona' using errcode = '42501'; end if;
  perform 1 from public.per_banco where id = p_cuenta and ficha_id = p_ficha and estado = 'por_confirmar' for update;
  if not found then raise exception 'esa cuenta ya no está por confirmar: volvé a abrir la ficha' using errcode = 'P0001', detail = 'cambio'; end if;
  if p_vale then
    update public.per_banco set estado = 'reemplazada', resuelta_por = auth.uid(), resuelta_en = now() where ficha_id = p_ficha and estado = 'confirmada';
  end if;
  update public.per_banco set estado = case when p_vale then 'confirmada' else 'descartada' end, resuelta_por = auth.uid(), resuelta_en = now() where id = p_cuenta;
  perform public._per_anotar(p_ficha, p_local, case when p_vale then 'banco_confirmar' else 'banco_descartar' end, null);
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 9. Casillas con fecha: documento visto, aviso al seguro, aviso a la Caja. p_fecha null = desmarcar ──
create function public.per_confirmar(p_ficha uuid, p_local text, p_que text, p_fecha date)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._per_porton(p_local, p_ficha, true);
  if p_que is null or p_que not in ('documento', 'seguro', 'caja') then raise exception 'casilla desconocida' using errcode = '22023'; end if;
  if p_fecha not between date '1990-01-01' and public._per_hoy() then raise exception 'la fecha no puede ser después de hoy' using errcode = '22023'; end if;
  if p_que = 'documento' then
    update public.per_fichas set documento_visto_en = p_fecha, documento_visto_por = case when p_fecha is not null then auth.uid() end where id = p_ficha and (p_fecha is null or documento is not null);
    if not found then raise exception 'primero cargá el documento' using errcode = '22023'; end if;
  else
    update public.per_contratos set aviso_seguro_en = case when p_que = 'seguro' then p_fecha else aviso_seguro_en end, aviso_seguro_por = case when p_que = 'seguro' then auth.uid() else aviso_seguro_por end,
           aviso_caja_en = case when p_que = 'caja' then p_fecha else aviso_caja_en end, aviso_caja_por = case when p_que = 'caja' then auth.uid() else aviso_caja_por end
     where ficha_id = p_ficha and location_id = p_local and salida is null;
    if not found then raise exception 'esta persona está de baja' using errcode = 'P0001', detail = 'de_baja'; end if;
  end if;
  perform public._per_anotar(p_ficha, p_local, 'confirmar', jsonb_build_object('que', p_que, 'fecha', p_fecha));
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 10. Baja y vuelta: la ficha no se borra. La cuenta para entrar a la app se corta aparte (Admin → Usuarios) ──
-- La baja la confirma el dueño o el contador: directo, o sobre un pedido del encargado. Hasta el último día INCLUSIVE la persona sigue activa en
-- todo. Pasado ese día la cierra cualquiera de los tres (menos el interesado) con un toque: is_active lo leen propinas, horarios y conteo, y no se cambia solo ni con cron.
create function public._per_baja_revisar(p_ficha uuid, p_local text, p_salida date, p_motivo text) returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_ingreso date;
begin
  select ingreso into v_ingreso from public.per_contratos where ficha_id = p_ficha and location_id = p_local and salida is null;
  if not found then raise exception 'esta persona ya está de baja' using errcode = 'P0001', detail = 'de_baja'; end if;
  if p_salida is null or p_salida < v_ingreso then raise exception 'revisá el último día: no puede ser antes del ingreso' using errcode = '22023'; end if;
  if p_salida > public._per_hoy() + 90 then raise exception 'el último día puede ser hasta 90 días para adelante' using errcode = '22023'; end if;
  if p_motivo is null or length(p_motivo) not between 3 and 300 then raise exception 'escribí el motivo de la baja' using errcode = 'P0001', detail = 'falta_motivo'; end if;
end $$;

-- La baja de verdad: cierra el contrato con el último día y desactiva. Solo sobre una programada.
create function public._per_cerrar_baja(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare b public.per_bajas_pedidas;
begin
  select * into strict b from public.per_bajas_pedidas where id = p_id and estado = 'programada';
  perform public._per_baja_revisar(b.ficha_id, b.location_id, b.salida, b.motivo);
  update public.per_contratos set salida = b.salida, salida_motivo = b.motivo where ficha_id = b.ficha_id and location_id = b.location_id and salida is null;
  update public.employees e set is_active = false from public.per_ficha_empleados x where x.ficha_id = b.ficha_id and e.id = x.empleado_id and e.location_id = b.location_id and e.is_active;
  update public.per_bajas_pedidas set estado = 'hecha', resuelta_por = auth.uid(), resuelta_en = now() where id = b.id;
  perform public._per_anotar(b.ficha_id, b.location_id, 'baja', jsonb_build_object('salida', b.salida), b.motivo);
end $$;

-- Deja confirmada una baja; si el último día ya pasó, la cierra en el acto
create function public._per_confirmar_baja(p_id uuid) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare b public.per_bajas_pedidas;
begin
  update public.per_bajas_pedidas set estado = 'programada', confirmada_por = auth.uid(), confirmada_en = now() where id = p_id and estado = 'pedida' returning * into strict b;
  perform public._per_anotar(b.ficha_id, b.location_id, 'baja_confirmar', jsonb_build_object('salida', b.salida), b.motivo);
  if b.salida < public._per_hoy() then perform public._per_cerrar_baja(b.id); end if;
end $$;

-- Una viva por persona y local
create function public._per_baja_hay(p_ficha uuid, p_local text) returns void language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.per_bajas_pedidas where ficha_id = p_ficha and location_id = p_local and estado in ('pedida', 'programada')) then
    raise exception 'ya hay una baja pedida o confirmada para esta persona' using errcode = 'P0001', detail = 'ya_pedida';
  end if;
end $$;

create function public.per_baja(p_ficha uuid, p_local text, p_salida date, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v uuid;
begin
  perform public._per_porton(p_local, p_ficha, true);
  perform public._per_sobre_si('dar', p_ficha);
  perform public._per_baja_revisar(p_ficha, p_local, p_salida, btrim(p_motivo));
  perform public._per_baja_hay(p_ficha, p_local);
  insert into public.per_bajas_pedidas (ficha_id, location_id, salida, motivo, motivo_por, por) values (p_ficha, p_local, p_salida, btrim(p_motivo), auth.uid(), auth.uid()) returning id into v;
  perform public._per_confirmar_baja(v);
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

create function public.per_baja_pedir(p_ficha uuid, p_local text, p_salida date, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_todo boolean;
begin
  v_todo := public._per_porton(p_local, p_ficha, false) = 'todo';
  perform public._per_sobre_si('pedir', p_ficha);
  if v_todo and not public._per_es_mia(p_ficha) then raise exception 'vos podés darla directo: no hace falta pedirla' using errcode = '22023'; end if;
  perform public._per_baja_revisar(p_ficha, p_local, p_salida, btrim(p_motivo));
  perform public._per_baja_hay(p_ficha, p_local);
  insert into public.per_bajas_pedidas (ficha_id, location_id, salida, motivo, motivo_por, por) values (p_ficha, p_local, p_salida, btrim(p_motivo), auth.uid(), auth.uid());
  perform public._per_anotar(p_ficha, p_local, 'baja_pedir', jsonb_build_object('salida', p_salida), btrim(p_motivo));
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- p_pedido = el que se vio en pantalla: si lo corrigieron, es otro. confirmar y rechazar una pedida: dueño o contador. retirar: una pedida, quien la
-- pidió; una confirmada, el dueño o el contador. cerrar una confirmada: ellos desde el último día; el encargado, pasado ese día.
create function public.per_baja_resolver(p_ficha uuid, p_local text, p_pedido uuid, p_que text, p_respuesta text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare b public.per_bajas_pedidas; v_todo boolean; v_resp text := nullif(btrim(p_respuesta), '');
begin
  if p_que is null or p_que not in ('confirmar', 'rechazar', 'retirar', 'cerrar') then raise exception 'falta decir qué se hace con la baja' using errcode = '22023'; end if;
  v_todo := public._per_porton(p_local, p_ficha, p_que in ('confirmar', 'rechazar')) = 'todo';
  perform public._per_sobre_si(p_que, p_ficha, null, p_pedido);
  select * into b from public.per_bajas_pedidas where id = p_pedido and ficha_id = p_ficha and location_id = p_local
     and (estado = 'pedida' and p_que <> 'cerrar' or estado = 'programada' and p_que in ('retirar', 'cerrar')) for update;
  if not found then raise exception 'esa baja cambió: volvé a abrir la ficha' using errcode = 'P0001', detail = 'cambio'; end if;
  if p_que = 'confirmar' then perform public._per_confirmar_baja(b.id);
  elsif p_que = 'cerrar' then
    if public._per_hoy() < b.salida + (case when v_todo then 0 else 1 end) then raise exception 'todavía no pasó el último día' using errcode = '22023'; end if;
    perform public._per_cerrar_baja(b.id);
  else
    if p_que = 'retirar' and b.estado = 'pedida' and b.por is distinct from auth.uid() then raise exception 'el pedido lo retira quien lo hizo' using errcode = '42501'; end if;
    if p_que = 'retirar' and b.estado = 'programada' and v_todo is not true then raise exception 'ya está confirmada: la anula el dueño o el contador' using errcode = '42501'; end if;
    if p_que = 'rechazar' and (v_resp is null or length(v_resp) not between 3 and 300) then raise exception 'escribí por qué no' using errcode = 'P0001', detail = 'falta_motivo'; end if;
    update public.per_bajas_pedidas set estado = case p_que when 'rechazar' then 'rechazada' else 'retirada' end, respuesta = case when p_que = 'rechazar' then v_resp end, resuelta_por = auth.uid(), resuelta_en = now() where id = b.id;
    perform public._per_anotar(p_ficha, p_local, case p_que when 'rechazar' then 'baja_rechazar' else 'baja_retirar' end, jsonb_build_object('salida', b.salida, 'confirmada', b.estado = 'programada'), case when p_que = 'rechazar' then v_resp end);
  end if;
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- Corregir el último día o el motivo. Una pedida: quien la pidió (sigue pedida), o el dueño o el contador (queda confirmada con lo nuevo). Una
-- confirmada: solo ellos. Quien la pidió primero no se pierde.
create function public.per_baja_corregir(p_ficha uuid, p_local text, p_pedido uuid, p_salida date, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare b public.per_bajas_pedidas; v_todo boolean; v uuid;
begin
  v_todo := public._per_porton(p_local, p_ficha, false) = 'todo';
  perform public._per_sobre_si('corregir', p_ficha);
  select * into b from public.per_bajas_pedidas where id = p_pedido and ficha_id = p_ficha and location_id = p_local and estado in ('pedida', 'programada') for update;
  if not found then raise exception 'esa baja cambió: volvé a abrir la ficha' using errcode = 'P0001', detail = 'cambio'; end if;
  if v_todo is not true and b.estado = 'programada' then raise exception 'ya está confirmada: la corrige el dueño o el contador' using errcode = '42501'; end if;
  if v_todo is not true and b.por is distinct from auth.uid() then raise exception 'el pedido lo corrige quien lo hizo' using errcode = '42501'; end if;
  perform public._per_baja_revisar(p_ficha, p_local, p_salida, btrim(p_motivo));
  update public.per_bajas_pedidas set estado = 'corregida', resuelta_por = auth.uid(), resuelta_en = now() where id = b.id;
  insert into public.per_bajas_pedidas (ficha_id, location_id, salida, motivo, motivo_por, por)
  values (p_ficha, p_local, p_salida, btrim(p_motivo), case when btrim(p_motivo) = b.motivo then b.motivo_por else auth.uid() end, b.por) returning id into v;
  perform public._per_anotar(p_ficha, p_local, 'baja_corregir', jsonb_build_object('antes', b.salida, 'salida', p_salida), btrim(p_motivo));
  if v_todo then perform public._per_confirmar_baja(v); end if;
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

create function public.per_volver(p_ficha uuid, p_local text, p_ingreso date)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_emp uuid;
begin
  perform public._per_porton(p_local, p_ficha, false);
  perform public._per_sobre_si('volver', p_ficha);
  if exists (select 1 from public.per_contratos where ficha_id = p_ficha and location_id = p_local and salida is null) then raise exception 'esta persona ya está activa' using errcode = 'P0001', detail = 'activa'; end if;
  if p_ingreso is null or p_ingreso > public._per_hoy() + 90 or p_ingreso <= (select max(salida) from public.per_contratos where ficha_id = p_ficha and location_id = p_local) then
    raise exception 'revisá desde cuándo vuelve: tiene que ser después de la salida' using errcode = '22023';
  end if;
  select e.id into v_emp from public.per_ficha_empleados x join public.employees e on e.id = x.empleado_id where x.ficha_id = p_ficha and e.location_id = p_local order by x.principal desc, x.en desc limit 1;
  if v_emp is null then raise exception 'esta persona ya no figura en Empleados de este local' using errcode = '22023'; end if;
  insert into public.per_contratos (ficha_id, location_id, ingreso, por) values (p_ficha, p_local, p_ingreso, auth.uid());   -- relación, avisos y tarifa vuelven a «Por completar»
  update public.employees set is_active = true where id = v_emp and not is_active;
  perform public._per_anotar(p_ficha, p_local, 'vuelta', jsonb_build_object('ingreso', p_ingreso));
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 11. Una persona, una ficha: sumar otra fila de Empleados. Si esa fila ya tenía ficha y todavía no hay tarifas ni cuentas, se juntan:
-- lo que a esta le falta lo toma de la otra, queda el ingreso más viejo, y el contrato de otro local pasa a esta. La cuenta de esta vuelve a
-- «por confirmar»: se confirmó para otra persona. Una fila de otro local tiene que tener ficha allá ──
create function public.per_unir(p_ficha uuid, p_local text, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_otra uuid; v_loc text; o public.per_fichas;
begin
  perform public._per_porton(p_local, p_ficha, true);
  perform public._per_sobre_si('juntar', p_ficha, p_empleado);   -- de los dos lados: juntarse a una ficha que trabaja es reactivarse
  select location_id into v_loc from public.employees where id = p_empleado;
  if v_loc is null or public._per_acceso(v_loc) is distinct from 'todo' then raise exception 'esa persona no es de un local que veas' using errcode = '22023'; end if;
  select ficha_id into v_otra from public.per_ficha_empleados where empleado_id = p_empleado;
  if v_otra = p_ficha then return public.per_ficha(p_ficha, p_local); end if;
  if v_otra is null then
    if v_loc <> p_local then raise exception 'primero abrile la ficha en su local' using errcode = '22023'; end if;
    insert into public.per_ficha_empleados (empleado_id, ficha_id, location_id, por) values (p_empleado, p_ficha, v_loc, auth.uid());
  else
    if exists (select 1 from public.per_tarifas where ficha_id = v_otra) or exists (select 1 from public.per_banco where ficha_id = v_otra)
       or exists (select 1 from public.per_contratos where ficha_id = v_otra and salida is not null) or exists (select 1 from public.per_bajas_pedidas where ficha_id = v_otra and estado in ('pedida', 'programada')) then
      raise exception 'la otra ficha ya tiene tarifa, cuenta o una baja: abrí esa y sumale esta' using errcode = 'P0001', detail = 'tiene_datos';
    end if;
    update public.per_fichas set unida_a = p_ficha, version = version + 1 where id = v_otra returning * into o;
    update public.per_fichas f set version = f.version + 1, telefono = coalesce(f.telefono, o.telefono), nombre_completo = coalesce(f.nombre_completo, o.nombre_completo), nacimiento = coalesce(f.nacimiento, o.nacimiento),
           documento = coalesce(f.documento, o.documento), documento_vence = case when f.documento is null then o.documento_vence else f.documento_vence end,
           emergencia_nombre = case when f.emergencia_telefono is null then o.emergencia_nombre else f.emergencia_nombre end, emergencia_telefono = coalesce(f.emergencia_telefono, o.emergencia_telefono)
     where f.id = p_ficha;
    update public.per_ficha_empleados set ficha_id = p_ficha, principal = false where ficha_id = v_otra;
    -- las dos trabajando en el mismo local: queda el contrato de esta, con el ingreso más viejo (si no pisa un período ya cerrado)
    update public.per_contratos c set relacion = coalesce(c.relacion, x.relacion), aviso_seguro_en = coalesce(c.aviso_seguro_en, x.aviso_seguro_en), aviso_seguro_por = case when c.aviso_seguro_en is null then x.aviso_seguro_por else c.aviso_seguro_por end,
           aviso_caja_en = coalesce(c.aviso_caja_en, x.aviso_caja_en), aviso_caja_por = case when c.aviso_caja_en is null then x.aviso_caja_por else c.aviso_caja_por end,
           ingreso = case when x.ingreso < c.ingreso and not exists (select 1 from public.per_contratos z where z.ficha_id = p_ficha and z.location_id = c.location_id and z.salida >= x.ingreso) then x.ingreso else c.ingreso end
      from public.per_contratos x where c.ficha_id = p_ficha and c.salida is null and x.ficha_id = v_otra and x.location_id = c.location_id;
    update public.per_contratos c set ficha_id = p_ficha where c.ficha_id = v_otra
       and not exists (select 1 from public.per_contratos x where x.ficha_id = p_ficha and x.location_id = c.location_id and x.salida is null);
    perform public._per_anotar(v_otra, p_local, 'unir', jsonb_build_object('a', p_ficha));
  end if;
  update public.per_banco b set estado = case when exists (select 1 from public.per_banco x where x.ficha_id = p_ficha and x.estado = 'por_confirmar') then 'reemplazada' else 'por_confirmar' end,
         resuelta_por = case when exists (select 1 from public.per_banco x where x.ficha_id = p_ficha and x.estado = 'por_confirmar') then auth.uid() end,
         resuelta_en = case when exists (select 1 from public.per_banco x where x.ficha_id = p_ficha and x.estado = 'por_confirmar') then now() end
   where b.ficha_id = p_ficha and b.estado = 'confirmada';
  perform public._per_anotar(p_ficha, p_local, 'unir', jsonb_build_object('empleado', p_empleado, 'otra', v_otra));
  return public.per_ficha(p_ficha, p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 12. Salarios mínimos: los carga el contador o el dueño ──
create function public.per_minimos(p_local text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public._per_acceso(p_local) is distinct from 'todo' then raise exception 'los mínimos los ve el dueño o el contador' using errcode = '42501'; end if;
  return jsonb_build_object('local', p_local, 'hoy', public._per_hoy(), 'minimos', coalesce((select jsonb_agg(jsonb_build_object('rol', m.rol, 'decreto', m.decreto, 'por_mes', m.por_mes_crc, 'desde', m.desde,
           'por', (select full_name from public.profiles where id = m.por)) order by m.rol, m.desde desc, m.n desc) from public.salarios_minimos m where m.location_id = p_local), '[]'::jsonb));
end $$;

create function public.per_minimo_guardar(p_local text, p_rol text, p_decreto text, p_por_mes numeric, p_desde date)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._per_porton(p_local, null, true);
  if p_rol is null or p_rol not in ('salonero', 'barman', 'barback', 'runner', 'cocina', 'cajero', 'manager') then raise exception 'elegí el puesto' using errcode = '22023'; end if;
  if length(coalesce(btrim(p_decreto), '')) not between 3 and 80 then raise exception 'escribí el número del decreto' using errcode = '22023'; end if;
  if p_por_mes is null or p_por_mes not between 0.01 and 99999999 then raise exception 'revisá el mínimo: tiene que ser mayor que cero' using errcode = '22023'; end if;
  if p_desde is null or p_desde not between date '2000-01-01' and public._per_hoy() + 400 then raise exception 'revisá desde cuándo rige' using errcode = '22023'; end if;
  insert into public.salarios_minimos (location_id, rol, decreto, por_mes_crc, desde, por) values (p_local, p_rol::public.user_role, btrim(p_decreto), p_por_mes, p_desde, auth.uid());
  return public.per_minimos(p_local);
exception when integrity_constraint_violation then raise exception 'no se pudo guardar: hay un dato repetido o mal escrito' using errcode = '22023';   -- sin el detalle de Postgres
end $$;

-- ── 13. Permisos: anon nada; authenticated, solo las de la app ──
do $perm$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname like 'per\_%' or p.proname like '\_per\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname like 'per\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $perm$;

comment on table public.per_fichas       is '327: una ficha por persona. Datos personales: solo por funciones; el encargado ve teléfono y emergencia, el resto owner y contador.';
comment on table public.per_banco        is '327: cuentas para pagar. Solo owner y contador, por funciones. Una nueva espera «por confirmar»; no la confirma quien la cargó.';
comment on table public.per_tarifas      is '327: solo inserta. La que rige un día la dice _per_tarifa_en: nunca cero, vacío si no hay.';
comment on table public.salarios_minimos is '327: mínimos por mes, por decreto, puesto y vigencia. Solo inserta. Los carga el contador o el dueño.';

commit;
