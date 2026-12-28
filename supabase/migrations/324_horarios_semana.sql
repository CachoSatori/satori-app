-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 324 · Horarios del personal, PR 1: la semana de salón y barra en la app                 ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Spec: SPEC-horarios-personal (27-dic), fila «PR 1» de §9.
--
-- Qué crea (todo nuevo, todo con local; nada con local fijo):
--   · hor_puestos y empleado_puestos: qué puestos tiene cada local y quién los cubre. Sin marcar nada, vale el rol de la persona.
--   · hor_plantillas y hor_plantilla_turnos: una por local y temporada, con cantidades por día y los topes del dueño (6 turnos, 1 doble).
--   · hor_semanas y hor_turnos: borrador → publicada. Un turno es del día en que ABRE, aunque cruce la medianoche (salida <= entrada).
--   · hor_cambios: solo inserta. Publicar (con los avisos pasados por alto) y cada cambio después de publicar, con quién y por qué.
-- Reglas: dos turnos que se pisan, o alguien inactivo o de otro local sin habilitar → FRENA. 6 turnos y 1 doble por semana → avisa y
-- publicar pide motivo. El refuerzo con la mañana de la misma área cuenta UN turno. On call y prueba no cuentan. El conteo y el choque
-- miran todos los locales. Dos aparatos: cada celda viaja con la versión que se vio; si otro la tocó, no se pisa y vuelve lo que hay.
-- Quién: owner y manager de su local arman; el contador lee; el personal lee SOLO lo publicado de su local, sin horas, topes ni avisos.
-- hor_curva: venta por hora en PORCENTAJE del día (gerencia). Nunca devuelve colones ni facturas, a nadie.
-- Tablas: RLS sin políticas ni permisos; todo por funciones; anon, nada.
-- No siembra personas ni puestos: hor_preparar (o la primera semana desde plantilla) crea los puestos y las 3 plantillas del local.
-- No toca employees, caja (I5), propinas ni sagrados. Sin pg_net. Vuelta atrás: scripts/sql/324_rollback.sql. Pruebas: 324_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda324$
begin
  if to_regprocedure('public.puede_ver_local_estricto(text)') is null or to_regprocedure('public.get_my_role()') is null
     or to_regprocedure('public.pos_ventas_tiempos(text,date,date)') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'employees'
                      and column_name = 'location_id' and data_type = 'text') then
    raise exception '324: falta algo de la 193 o la 244. Se para sin tocar nada';
  end if;
  if exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and (relname like 'hor\_%' or relname = 'empleado_puestos'))
     or exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'hor\_%' or proname like '\_hor\_%')) then
    raise exception '324: ya hay tablas o funciones de horarios. Se para sin tocar nada';
  end if;
end $guarda324$;

-- ── 1. Tablas ──
create table public.hor_puestos (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null references public.locations (id),
  area         text        not null check (area in ('salon', 'barra', 'caja', 'manager')),
  nombre       text        not null check (length(btrim(nombre)) between 1 and 30),
  roles        public.user_role[] not null default '{}',
  orden        integer     not null default 0,
  activo       boolean     not null default true,
  por          uuid,
  en           timestamptz not null default now()
);
create unique index hor_puestos_nombre_uq on public.hor_puestos (location_id, lower(btrim(nombre))) where activo;

create table public.empleado_puestos (
  empleado_id  uuid        not null references public.employees (id) on delete cascade,
  puesto_id    uuid        not null references public.hor_puestos (id),
  por          uuid,
  en           timestamptz not null default now(),
  primary key (empleado_id, puesto_id)
);
create index empleado_puestos_puesto_idx on public.empleado_puestos (puesto_id);

create table public.hor_plantillas (
  location_id  text        not null references public.locations (id),
  temporada    text        not null check (temporada in ('alta', 'media', 'baja')),
  max_turnos   smallint    not null default 6 check (max_turnos between 1 and 14),
  max_dobles   smallint    not null default 1 check (max_dobles between 0 and 7),
  version      integer     not null default 1,
  por          uuid,
  en           timestamptz not null default now(),
  primary key (location_id, temporada)
);

create table public.hor_plantilla_turnos (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null,
  temporada    text        not null,
  puesto_id    uuid        not null references public.hor_puestos (id),
  entrada      time        not null,
  salida       time        not null,
  tipo         text        not null default 'normal' check (tipo in ('normal', 'refuerzo', 'on_call', 'prueba')),
  cantidades   smallint[]  not null check (array_ndims(cantidades) = 1 and array_length(cantidades, 1) = 7   -- lunes … domingo
                                           and array_position(cantidades, null) is null and 0 <= all (cantidades) and 9 >= all (cantidades)),
  orden        integer     not null default 0,
  foreign key (location_id, temporada) references public.hor_plantillas (location_id, temporada),
  check (entrada <> salida)
);
create index hor_plantilla_turnos_idx on public.hor_plantilla_turnos (location_id, temporada);

create table public.hor_semanas (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  lunes         date        not null check (extract(isodow from lunes) = 1),
  temporada     text        not null check (temporada in ('alta', 'media', 'baja')),
  estado        text        not null default 'borrador' check (estado in ('borrador', 'publicada')),
  revision      integer     not null default 1,      -- sube con cada cambio: se publica solo lo que se vio
  creada_por    uuid,
  creada_en     timestamptz not null default now(),
  publicada_por uuid,
  publicada_en  timestamptz,
  cambiada_en   timestamptz,                         -- último cambio después de publicar
  quitados      uuid[]      not null default '{}',   -- ids de turnos quitados: un alta reenviada no los revive
  unique (location_id, lunes),
  check ((estado = 'publicada') = (publicada_en is not null))
);

create table public.hor_turnos (
  id           uuid        primary key,
  semana_id    uuid        not null references public.hor_semanas (id),
  dia          date        not null,                 -- el día en que ABRE
  puesto_id    uuid        not null references public.hor_puestos (id),
  entrada      time        not null,
  salida       time        not null,                 -- <= entrada: termina al día siguiente
  tipo         text        not null default 'normal' check (tipo in ('normal', 'refuerzo', 'on_call', 'prueba')),
  plaza        smallint    not null default 1 check (plaza between 1 and 99),
  empleado_id  uuid        references public.employees (id) on delete set null,   -- vacío = sin cubrir
  version      integer     not null default 1,
  ultimo_op    uuid,
  por          uuid,
  en           timestamptz not null default now(),
  check (entrada <> salida)
);
create index hor_turnos_semana_idx on public.hor_turnos (semana_id);
create index hor_turnos_empleado_idx on public.hor_turnos (empleado_id, dia) where empleado_id is not null;
create index hor_turnos_puesto_idx on public.hor_turnos (puesto_id);

create table public.hor_cambios (
  id           uuid        primary key default gen_random_uuid(),
  semana_id    uuid        not null references public.hor_semanas (id),
  accion       text        not null check (accion in ('publicar', 'cambiar', 'agregar', 'quitar')),
  turno_id     uuid,
  antes        jsonb,
  despues      jsonb,
  avisos       jsonb,                                -- reglas pasadas por alto, al publicar o al cambiar una publicada
  motivo       text,
  por          uuid        not null,
  en           timestamptz not null default clock_timestamp(),
  check (accion = 'publicar' or motivo is not null),
  check (avisos is null or motivo is not null)
);
create index hor_cambios_semana_idx on public.hor_cambios (semana_id, en);

create function public._hor_cambios_solo_inserta() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin raise exception 'hor_cambios solo inserta: el rastro no se cambia ni se borra' using errcode = '42501'; end $$;
create trigger hor_cambios_solo_inserta before update or delete on public.hor_cambios
  for each row execute function public._hor_cambios_solo_inserta();

do $rls$ declare t text; begin
  foreach t in array array['hor_puestos', 'empleado_puestos', 'hor_plantillas', 'hor_plantilla_turnos', 'hor_semanas', 'hor_turnos', 'hor_cambios'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $rls$;

-- ── 2. Ayudantes internos ──
create function public._hor_hoy() returns date language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'America/Costa_Rica')::date $$;

-- 'edita' (owner, manager del local) · 'lee' (contador) · 'personal' (los demás roles activos del local) · null = nada
create function public._hor_acceso(p_local text) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case when not public.puede_ver_local_estricto(p_local) then null
              when r in ('owner', 'manager') then 'edita' when r = 'contador' then 'lee' when r is not null then 'personal' end
    from (select (select public.get_my_role())::text as r) x $$;

-- Portón de toda escritura: permiso, local activo y semana válida. Toma el candado: se escribe de a uno (son milisegundos), así dos
-- aparatos no meten a la misma persona en dos turnos a la vez, ni siquiera desde dos locales.
create function public._hor_porton(p_local text, p_lunes date default null) returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if public._hor_acceso(p_local) is distinct from 'edita' then
    raise exception 'solo el owner o el manager de este local arma el horario' using errcode = '42501';
  end if;
  if not exists (select 1 from public.locations where id = p_local and is_active) then
    raise exception 'el local no está activo' using errcode = '22023';
  end if;
  if p_lunes is not null and (extract(isodow from p_lunes) <> 1 or p_lunes not between public._hor_hoy() - 400 and public._hor_hoy() + 200) then
    raise exception 'la semana tiene que empezar un lunes cercano' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('hor-escribir', 0));
end $$;

create function public._hor_rango(p_dia date, p_entrada time, p_salida time) returns tsrange
language sql immutable set search_path = public, pg_temp as $$
  select tsrange(p_dia + p_entrada, p_dia + p_salida + case when p_salida <= p_entrada then interval '1 day' else interval '0' end, '[)') $$;

-- ¿Se la puede poner en este local? Activa y (de este local, o habilitada en algún puesto de acá)
create function public._hor_empleado_vale(p_local text, p_empleado uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.employees e where e.id = p_empleado and e.is_active
     and (e.location_id = p_local or exists (select 1 from public.empleado_puestos ep join public.hor_puestos p on p.id = ep.puesto_id
                                              where ep.empleado_id = e.id and p.location_id = p_local and p.activo))) $$;

-- ¿Ya tiene otro turno que se pisa, en cualquier local?
create function public._hor_se_pisa(p_empleado uuid, p_turno uuid, p_dia date, p_entrada time, p_salida time) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.hor_turnos x where x.empleado_id = p_empleado and x.id is distinct from p_turno
     and x.dia between p_dia - 1 and p_dia + 1
     and public._hor_rango(x.dia, x.entrada, x.salida) && public._hor_rango(p_dia, p_entrada, p_salida)) $$;

-- Turnos y dobles de la semana, contando los demás locales. El refuerzo con un turno de mañana (entra antes de las 15:00) de la misma
-- área el mismo día no suma. On call y prueba no cuentan.
create function public._hor_cuentas(p_semana uuid) returns table (empleado_id uuid, turnos integer, dobles integer)
language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select lunes from public.hor_semanas where id = p_semana),
  t as (select x.empleado_id, x.dia, x.tipo, x.entrada, p.area, p.location_id
          from public.hor_turnos x join public.hor_puestos p on p.id = x.puesto_id, s
         where x.dia between s.lunes and s.lunes + 6 and x.tipo in ('normal', 'refuerzo')
           and x.empleado_id in (select y.empleado_id from public.hor_turnos y where y.semana_id = p_semana)),
  d as (select t.empleado_id, t.dia, count(*) filter (where not (t.tipo = 'refuerzo' and exists (
            select 1 from t m where m.empleado_id = t.empleado_id and m.dia = t.dia and m.area = t.area and m.location_id = t.location_id
               and m.tipo = 'normal' and m.entrada < time '15:00')))::int as n
          from t group by t.empleado_id, t.dia)
  select d.empleado_id, sum(n)::int, (count(*) filter (where n >= 2))::int from d group by d.empleado_id $$;

-- Los avisos que piden motivo para publicar (las reglas del dueño)
create function public._hor_avisos(p_semana uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('empleado_id', x.empleado_id, 'nombre', e.full_name, 'regla', x.regla, 'valor', x.valor, 'max', x.tope)
                            order by e.full_name, e.id, x.regla), '[]'::jsonb)
    from (select c.empleado_id, r.regla, r.valor, r.tope
            from public.hor_semanas s
            left join public.hor_plantillas p on p.location_id = s.location_id and p.temporada = s.temporada
            cross join lateral public._hor_cuentas(s.id) c
            cross join lateral (values ('turnos', c.turnos, coalesce(p.max_turnos, 6)), ('dobles', c.dobles, coalesce(p.max_dobles, 1))) r(regla, valor, tope)
           where s.id = p_semana and r.valor > r.tope) x join public.employees e on e.id = x.empleado_id $$;

create function public._hor_turno_json(t public.hor_turnos) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('dia', t.dia, 'puesto', (select nombre from public.hor_puestos where id = t.puesto_id),
    'entrada', to_char(t.entrada, 'HH24:MI'), 'salida', to_char(t.salida, 'HH24:MI'), 'tipo', t.tipo,
    'empleado_id', t.empleado_id, 'empleado', (select full_name from public.employees where id = t.empleado_id)) $$;

-- Puestos y plantillas de arranque de un local que todavía no tiene. Los horarios los dio el dueño (27-dic) y las cantidades son su
-- dotación de temporada alta; media y baja arrancan iguales. Todo se edita en «Plantillas».
create function public._hor_arrancar(p_local text) returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_t text;
begin
  if exists (select 1 from public.hor_plantillas where location_id = p_local) then return; end if;
  insert into public.hor_puestos (location_id, area, nombre, roles, orden, por)
  select p_local, x.area, x.nombre, x.roles::public.user_role[], x.orden, auth.uid()
    from (values ('barra', 'Barra', '{barman,barback}', 10), ('salon', 'Salón', '{salonero}', 20), ('salon', 'Runner', '{runner,barback,barman,salonero}', 30),
                 ('caja', 'Caja', '{cajero}', 40), ('manager', 'Manager', '{manager}', 50)) x(area, nombre, roles, orden)
   where not exists (select 1 from public.hor_puestos p where p.location_id = p_local and p.activo and lower(btrim(p.nombre)) = lower(x.nombre));
  foreach v_t in array array['alta', 'media', 'baja'] loop
    insert into public.hor_plantillas (location_id, temporada, por) values (p_local, v_t, auth.uid());
    insert into public.hor_plantilla_turnos (location_id, temporada, puesto_id, entrada, salida, tipo, cantidades, orden)
    select p_local, v_t, p.id, x.e::time, x.s::time, x.tipo, array_fill(x.n::smallint, array[7]), x.orden
      from (values ('Barra', '11:00', '16:00', 'normal', 2, 1), ('Salón', '11:00', '16:00', 'normal', 2, 2),
                   ('Barra', '16:00', '22:00', 'normal', 1, 3), ('Barra', '18:00', '23:00', 'refuerzo', 1, 4),
                   ('Salón', '16:00', '22:00', 'normal', 1, 5), ('Salón', '17:00', '23:00', 'normal', 1, 6), ('Salón', '18:00', '23:00', 'normal', 1, 7),
                   ('Runner', '18:00', '23:00', 'normal', 2, 8), ('Caja', '18:00', '23:00', 'normal', 1, 9), ('Manager', '16:00', '23:00', 'normal', 1, 10)
           ) x(puesto, e, s, tipo, n, orden)
      join public.hor_puestos p on p.location_id = p_local and p.activo and lower(btrim(p.nombre)) = lower(x.puesto);
  end loop;
end $$;

-- ── 3. Leer una semana ──
-- p_lunes vacío = la que toca. Quien arma: esta semana si es lunes a miércoles y no está publicada; si no, la que viene. El resto: la de hoy
-- si está publicada; si no, la que viene si lo está; si no, la de hoy.
create function public.hor_semana(p_local text, p_lunes date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_acc text := public._hor_acceso(p_local); v_hoy date := public._hor_hoy(); v_esta date := date_trunc('week', public._hor_hoy())::date;
  v_lunes date; s public.hor_semanas; v_todo boolean;
begin
  if v_acc is null then raise exception 'sin acceso al horario de este local' using errcode = '42501'; end if;
  v_todo := v_acc in ('edita', 'lee');
  if p_lunes is not null then v_lunes := date_trunc('week', p_lunes)::date;
  elsif v_todo then
    v_lunes := case when extract(isodow from v_hoy) <= 3 and not exists (select 1 from public.hor_semanas where location_id = p_local and lunes = v_esta and estado = 'publicada')
                    then v_esta else v_esta + 7 end;
  else
    v_lunes := coalesce((select min(lunes) from public.hor_semanas where location_id = p_local and estado = 'publicada' and lunes in (v_esta, v_esta + 7)), v_esta);
  end if;
  select * into s from public.hor_semanas where location_id = p_local and lunes = v_lunes and (v_todo or estado = 'publicada');

  if not v_todo then   -- el personal: lo publicado y cubierto. Sin horas, topes, avisos, motivos ni quién la armó
    return jsonb_build_object('local', p_local, 'lunes', v_lunes, 'hoy', v_hoy, 'acceso', v_acc,
      'semana', case when s.id is not null then jsonb_build_object('estado', s.estado, 'publicada_en', s.publicada_en, 'cambiada_en', s.cambiada_en) end,
      'turnos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'dia', t.dia, 'puesto_id', t.puesto_id, 'entrada', to_char(t.entrada, 'HH24:MI'),
                   'salida', to_char(t.salida, 'HH24:MI'), 'tipo', t.tipo, 'plaza', t.plaza, 'empleado_id', t.empleado_id) order by t.dia, t.entrada, t.plaza, t.id)
                   from public.hor_turnos t join public.employees e on e.id = t.empleado_id
                  where t.semana_id = s.id and (t.dia < v_hoy or public._hor_empleado_vale(p_local, e.id))), '[]'::jsonb),
      'puestos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'area', p.area, 'nombre', p.nombre, 'orden', p.orden) order by p.orden, p.nombre, p.id)
                   from public.hor_puestos p where p.id in (select puesto_id from public.hor_turnos where semana_id = s.id)), '[]'::jsonb),
      'personas', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.full_name) order by e.full_name, e.id)
                   from public.employees e where e.id in (select t.empleado_id from public.hor_turnos t where t.semana_id = s.id
                                                             and (t.dia < v_hoy or public._hor_empleado_vale(p_local, t.empleado_id)))), '[]'::jsonb));
  end if;

  return jsonb_build_object('local', p_local, 'lunes', v_lunes, 'hoy', v_hoy, 'acceso', v_acc,
    'semana', case when s.id is not null then jsonb_build_object('estado', s.estado, 'temporada', s.temporada, 'revision', s.revision,
                'publicada_en', s.publicada_en, 'cambiada_en', s.cambiada_en, 'publicada_por', (select full_name from public.profiles where id = s.publicada_por)) end,
    -- quien está de baja o pasó a otro local no cubre de hoy en adelante: la celda vuelve vacía y dice quién era
    'turnos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'dia', t.dia, 'puesto_id', t.puesto_id, 'entrada', to_char(t.entrada, 'HH24:MI'),
                 'salida', to_char(t.salida, 'HH24:MI'), 'tipo', t.tipo, 'plaza', t.plaza, 'version', t.version, 'por', (select full_name from public.profiles where id = t.por),
                 'empleado_id', case when t.dia < v_hoy or public._hor_empleado_vale(p_local, e.id) then t.empleado_id end,
                 'era', case when t.dia >= v_hoy and not public._hor_empleado_vale(p_local, e.id) then e.full_name end) order by t.dia, t.entrada, t.plaza, t.id)
                 from public.hor_turnos t left join public.employees e on e.id = t.empleado_id where t.semana_id = s.id), '[]'::jsonb),
    'puestos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'area', p.area, 'nombre', p.nombre, 'orden', p.orden, 'activo', p.activo) order by p.orden, p.nombre, p.id)
                 from public.hor_puestos p where p.location_id = p_local), '[]'::jsonb),
    'personas', public._hor_personas(p_local, s.id),
    'limites', jsonb_build_object('max_turnos', coalesce((select max_turnos from public.hor_plantillas where location_id = p_local and temporada = s.temporada), 6),
                                  'max_dobles', coalesce((select max_dobles from public.hor_plantillas where location_id = p_local and temporada = s.temporada), 1)),
    -- la dotación de la plantilla de esa temporada, por puesto, mañana o noche y día: pasarla solo avisa
    'dotacion', coalesce((select jsonb_agg(jsonb_build_object('puesto_id', q.puesto_id, 'manana', q.manana, 'dias', q.dias) order by q.puesto_id, q.manana) from (
                 select x.puesto_id, x.entrada < time '15:00' as manana, jsonb_build_array(sum(cantidades[1]), sum(cantidades[2]), sum(cantidades[3]), sum(cantidades[4]), sum(cantidades[5]), sum(cantidades[6]), sum(cantidades[7])) as dias
                   from public.hor_plantilla_turnos x where x.location_id = p_local and x.temporada = s.temporada and x.tipo in ('normal', 'refuerzo') group by 1, 2) q), '[]'::jsonb),
    -- lo que esas personas tienen fuera de esta semana y local: para el choque, el conteo de dos locales y los días seguidos
    'fuera', coalesce((select jsonb_agg(jsonb_build_object('empleado_id', t.empleado_id, 'dia', t.dia, 'entrada', to_char(t.entrada, 'HH24:MI'),
                 'salida', to_char(t.salida, 'HH24:MI'), 'tipo', t.tipo, 'area', p.area, 'otro_local', p.location_id <> p_local) order by t.dia, t.entrada, t.id)
                 from public.hor_turnos t join public.hor_puestos p on p.id = t.puesto_id
                where t.empleado_id is not null and t.dia between v_lunes - 7 and v_lunes + 7 and t.semana_id is distinct from s.id
                  and public._hor_empleado_vale(p_local, t.empleado_id)), '[]'::jsonb),
    'anterior', (select jsonb_build_object('lunes', a.lunes) from public.hor_semanas a where a.location_id = p_local and a.lunes between v_lunes - 56 and v_lunes - 7
                  and exists (select 1 from public.hor_turnos t where t.semana_id = a.id) order by a.lunes desc limit 1),
    'cambios', coalesce((select jsonb_agg(jsonb_build_object('accion', c.accion, 'antes', c.antes, 'despues', c.despues, 'avisos', c.avisos, 'motivo', c.motivo,
                 'por', (select full_name from public.profiles where id = c.por), 'en', c.en) order by c.en desc, c.id)
                 from public.hor_cambios c where c.semana_id = s.id), '[]'::jsonb));
end $$;

-- Las personas que se pueden poner (activas del local o habilitadas) + las que ya figuran en la semana
create function public._hor_personas(p_local text, p_semana uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.full_name, 'rol', e.role, 'activo', public._hor_empleado_vale(p_local, e.id),
           'de_otro_local', e.location_id is distinct from p_local, 'marcados', m.ids is not null,
           'puestos', coalesce(m.ids, case when e.location_id = p_local then (select jsonb_agg(p.id order by p.orden, p.id) from public.hor_puestos p
                                              where p.location_id = p_local and p.activo and e.role = any (p.roles)) end, '[]'::jsonb))
         order by e.full_name, e.id), '[]'::jsonb)
    from public.employees e
    left join lateral (select jsonb_agg(p.id order by p.orden, p.id) as ids from public.empleado_puestos ep join public.hor_puestos p on p.id = ep.puesto_id
                        where ep.empleado_id = e.id and p.location_id = p_local and p.activo) m on true
   where public._hor_empleado_vale(p_local, e.id) or e.id in (select t.empleado_id from public.hor_turnos t where t.semana_id = p_semana) $$;

-- ── 4. Armar: desde la plantilla o copiando la última semana ──
create function public.hor_semana_armar(p_local text, p_lunes date, p_modo text, p_temporada text, p_reemplazar_revision integer default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare s public.hor_semanas; a public.hor_semanas; r record; v_emp uuid; v_por text; v_vac jsonb := '[]'::jsonb; v_n integer := 0;
begin
  perform public._hor_porton(p_local, p_lunes);
  if p_lunes is null or p_modo is null or p_modo not in ('plantilla', 'copiar') or p_temporada is null or p_temporada not in ('alta', 'media', 'baja') then
    raise exception 'falta la semana, el modo o la temporada' using errcode = '22023';
  end if;
  select * into s from public.hor_semanas where location_id = p_local and lunes = p_lunes for update;
  if found then
    if s.estado = 'publicada' then raise exception 'esa semana ya está publicada: se cambia turno por turno' using errcode = 'P0001', detail = 'publicada'; end if;
    if exists (select 1 from public.hor_turnos where semana_id = s.id) and p_reemplazar_revision is null then
      raise exception 'esa semana ya tiene turnos' using errcode = 'P0001', detail = 'ya_hay';
    end if;
    if p_reemplazar_revision is not null and p_reemplazar_revision <> s.revision then
      raise exception 'alguien cambió esa semana mientras tanto' using errcode = 'P0001', detail = 'cambio';
    end if;
    update public.hor_semanas set temporada = p_temporada, revision = revision + 1,
           quitados = quitados || coalesce((select array_agg(id) from public.hor_turnos where semana_id = s.id), '{}') where id = s.id;
    delete from public.hor_turnos where semana_id = s.id;
  else
    insert into public.hor_semanas (location_id, lunes, temporada, creada_por) values (p_local, p_lunes, p_temporada, auth.uid()) returning * into s;
  end if;
  perform public._hor_arrancar(p_local);

  if p_modo = 'plantilla' then
    insert into public.hor_turnos (id, semana_id, dia, puesto_id, entrada, salida, tipo, plaza, por)
    select gen_random_uuid(), s.id, p_lunes + d.i - 1, x.puesto_id, x.entrada, x.salida, x.tipo,
           row_number() over (partition by d.i, x.puesto_id, x.entrada, x.salida, x.tipo order by x.orden, x.id, n.k), auth.uid()
      from public.hor_plantilla_turnos x join public.hor_puestos p on p.id = x.puesto_id and p.activo
      cross join generate_series(1, 7) d(i) cross join lateral generate_series(1, x.cantidades[d.i]) n(k)
     where x.location_id = p_local and x.temporada = p_temporada;
    if not found then raise exception 'la plantilla está vacía: cargale turnos primero' using errcode = 'P0001', detail = 'vacia'; end if;
  else
    select * into a from public.hor_semanas z where z.location_id = p_local and z.lunes between p_lunes - 56 and p_lunes - 7
       and exists (select 1 from public.hor_turnos t where t.semana_id = z.id) order by z.lunes desc limit 1;
    if not found then raise exception 'no hay una semana anterior para copiar' using errcode = 'P0001', detail = 'sin_anterior'; end if;
    for r in select t.*, e.full_name, e.is_active, p.nombre as puesto, p.activo as puesto_en_uso from public.hor_turnos t join public.hor_puestos p on p.id = t.puesto_id
               left join public.employees e on e.id = t.empleado_id where t.semana_id = a.id order by t.dia, t.entrada, p.orden, t.plaza, t.id loop
      r.dia := p_lunes + (r.dia - a.lunes);
      v_emp := r.empleado_id; v_por := null;
      if not r.puesto_en_uso then v_por := 'puesto';   -- no se copia, y se dice
      elsif v_emp is not null and not public._hor_empleado_vale(p_local, v_emp) then v_por := case when r.is_active then 'otro_local' else 'baja' end;
      elsif v_emp is not null and public._hor_se_pisa(v_emp, null, r.dia, r.entrada, r.salida) then v_por := 'se_pisa'; end if;
      if v_por is not null then
        v_vac := v_vac || jsonb_build_object('nombre', r.full_name, 'por', v_por, 'dia', r.dia, 'puesto', r.puesto,
                                             'entrada', to_char(r.entrada, 'HH24:MI'), 'salida', to_char(r.salida, 'HH24:MI'));
        v_emp := null;
        if v_por = 'puesto' then continue; end if;
      end if;
      insert into public.hor_turnos (id, semana_id, dia, puesto_id, entrada, salida, tipo, plaza, empleado_id, por)
      values (gen_random_uuid(), s.id, r.dia, r.puesto_id, r.entrada, r.salida, r.tipo, r.plaza, v_emp, auth.uid());
      v_n := v_n + 1;
    end loop;
    if v_n = 0 then raise exception 'los puestos de esa semana ya no se usan' using errcode = 'P0001', detail = 'sin_anterior'; end if;
  end if;
  return public.hor_semana(p_local, p_lunes) || jsonb_build_object('vaciados', v_vac);
end $$;

-- ── 5. Editar celdas ──
-- p_ops: [{op, tras?, turno, base, accion: guardar|quitar, dia, puesto_id, entrada, salida, tipo, plaza, empleado_id}]. Cada una por su cuenta, en
-- orden, y vuelve su resultado: ok · ya (reenvío, o ya estaba así) · choque (otro la tocó: NO se pisa) · frena (se_pisa, no_vale, puesto, datos).
-- `base` = versión que se vio (null = turno nuevo); `tras` = el pedido propio anterior sobre la misma celda, por si su respuesta se perdió.
create function public.hor_editar(p_local text, p_lunes date, p_ops jsonb, p_motivo text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  s public.hor_semanas; t public.hor_turnos; n public.hor_turnos; o jsonb; v_hay boolean; v_est text; v_por text; v_res jsonb := '[]'::jsonb;
  v_motivo text := nullif(btrim(p_motivo), ''); v_toco boolean := false; v_op uuid; v_cambios jsonb := '[]'::jsonb; v_av jsonb;
begin
  perform public._hor_porton(p_local, p_lunes);
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) not between 1 and 300 then
    raise exception 'faltan los cambios' using errcode = '22023';
  end if;
  select * into s from public.hor_semanas where location_id = p_local and lunes = p_lunes for update;
  if not found then raise exception 'esa semana todavía no se armó' using errcode = 'P0001', detail = 'sin_semana'; end if;
  if s.estado = 'publicada' and (v_motivo is null or length(v_motivo) not between 3 and 300) then
    raise exception 'la semana está publicada: escribí el motivo del cambio' using errcode = 'P0001', detail = 'falta_motivo';
  end if;
  for o in select x from jsonb_array_elements(p_ops) x loop
    v_op := (o->>'op')::uuid; v_est := null; v_por := null; n := null;
    if v_op is null or (o->>'turno') is null then raise exception 'falta el id del cambio' using errcode = '22023'; end if;
    select * into t from public.hor_turnos where id = (o->>'turno')::uuid; v_hay := found;
    if v_hay and t.semana_id <> s.id then v_est := 'frena'; v_por := 'datos';
    elsif v_hay and t.ultimo_op = v_op then v_est := 'ya';
    elsif o->>'accion' = 'quitar' then
      if not v_hay then v_est := 'ya';
      elsif t.version is distinct from (o->>'base')::int and (t.ultimo_op is null or t.ultimo_op is distinct from (o->>'tras')::uuid) then v_est := 'choque';
      else
        delete from public.hor_turnos where id = t.id; v_est := 'ok';
        update public.hor_semanas set quitados = quitados || t.id where id = s.id;
      end if;
    elsif o->>'accion' = 'guardar' then
      n.id := (o->>'turno')::uuid; n.semana_id := s.id; n.dia := (o->>'dia')::date; n.puesto_id := (o->>'puesto_id')::uuid;
      n.entrada := (o->>'entrada')::time; n.salida := (o->>'salida')::time; n.tipo := coalesce(o->>'tipo', 'normal');
      n.plaza := coalesce((o->>'plaza')::smallint, 1); n.empleado_id := (o->>'empleado_id')::uuid;
      if v_hay and (t.dia, t.puesto_id, t.entrada, t.salida, t.tipo, t.plaza, t.empleado_id) is not distinct from (n.dia, n.puesto_id, n.entrada, n.salida, n.tipo, n.plaza, n.empleado_id) then v_est := 'ya';
      elsif not v_hay and ((o->>'base') is not null or exists (select 1 from public.hor_semanas where id = s.id and n.id = any (quitados))) then v_est := 'choque';
      elsif v_hay and t.version is distinct from (o->>'base')::int and (t.ultimo_op is null or t.ultimo_op is distinct from (o->>'tras')::uuid) then v_est := 'choque';
      elsif n.dia is null or n.dia not between s.lunes and s.lunes + 6 or n.entrada is null or n.salida is null or n.entrada = n.salida
         or n.tipo not in ('normal', 'refuerzo', 'on_call', 'prueba') or n.plaza not between 1 and 99
         or upper(public._hor_rango(n.dia, n.entrada, n.salida)) - (n.dia + n.entrada) > interval '16 hours' then v_est := 'frena'; v_por := 'datos';
      elsif not exists (select 1 from public.hor_puestos p where p.id = n.puesto_id and p.location_id = p_local and (p.activo or p.id = t.puesto_id)) then v_est := 'frena'; v_por := 'puesto';
      elsif n.empleado_id is not null and n.empleado_id is distinct from t.empleado_id and not public._hor_empleado_vale(p_local, n.empleado_id) then v_est := 'frena'; v_por := 'no_vale';
      elsif n.empleado_id is not null and public._hor_se_pisa(n.empleado_id, n.id, n.dia, n.entrada, n.salida) then v_est := 'frena'; v_por := 'se_pisa';
      elsif v_hay then
        update public.hor_turnos set dia = n.dia, puesto_id = n.puesto_id, entrada = n.entrada, salida = n.salida, tipo = n.tipo, plaza = n.plaza,
               empleado_id = n.empleado_id, version = version + 1, ultimo_op = v_op, por = auth.uid(), en = now() where id = t.id returning * into n;
        v_est := 'ok';
      else
        insert into public.hor_turnos (id, semana_id, dia, puesto_id, entrada, salida, tipo, plaza, empleado_id, ultimo_op, por)
        values (n.id, s.id, n.dia, n.puesto_id, n.entrada, n.salida, n.tipo, n.plaza, n.empleado_id, v_op, auth.uid()) returning * into n;
        v_est := 'ok';
      end if;
    else raise exception 'acción desconocida' using errcode = '22023';
    end if;
    if v_est = 'ok' then
      v_toco := true;
      if s.estado = 'publicada' then
        v_cambios := v_cambios || jsonb_build_object('accion', case when o->>'accion' = 'quitar' then 'quitar' when v_hay then 'cambiar' else 'agregar' end, 'turno', o->>'turno',
          'antes', case when v_hay then public._hor_turno_json(t) end, 'despues', case when o->>'accion' = 'guardar' then public._hor_turno_json(n) end);
      end if;
    end if;
    v_res := v_res || jsonb_build_object('op', v_op, 'turno', o->>'turno', 'estado', v_est, 'por', v_por);
  end loop;
  -- El rastro va al final: la regla que pasa cada persona puesta se mira con todos los cambios adentro
  if v_cambios <> '[]'::jsonb then
    v_av := public._hor_avisos(s.id);
    insert into public.hor_cambios (semana_id, accion, turno_id, antes, despues, avisos, motivo, por)
    select s.id, x->>'accion', (x->>'turno')::uuid, nullif(x->'antes', 'null'::jsonb), nullif(x->'despues', 'null'::jsonb),
           (select jsonb_agg(a) from jsonb_array_elements(v_av) a where a->>'empleado_id' = x->'despues'->>'empleado_id'), v_motivo, auth.uid()
      from jsonb_array_elements(v_cambios) with ordinality q(x, i) order by i;
  end if;
  if v_toco then
    update public.hor_semanas set revision = revision + 1, cambiada_en = case when estado = 'publicada' then now() end where id = s.id;
  end if;
  return public.hor_semana(p_local, p_lunes) || jsonb_build_object('resultados', v_res);
end $$;

-- ── 6. Publicar ──
create function public.hor_publicar(p_local text, p_lunes date, p_revision integer, p_motivo text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare s public.hor_semanas; v_av jsonb; v_vac jsonb; v_motivo text := nullif(btrim(p_motivo), '');
begin
  perform public._hor_porton(p_local, p_lunes);
  select * into s from public.hor_semanas where location_id = p_local and lunes = p_lunes for update;
  if not found then raise exception 'esa semana todavía no se armó' using errcode = 'P0001', detail = 'sin_semana'; end if;
  if s.estado = 'publicada' then return public.hor_semana(p_local, p_lunes) || jsonb_build_object('ya_estaba', true); end if;
  if s.revision is distinct from p_revision then
    raise exception 'alguien cambió la semana mientras la mirabas: revisala antes de publicar' using errcode = 'P0001', detail = 'cambio';
  end if;
  -- quien está de baja o pasó a otro local no sale publicado de hoy en adelante: queda sin cubrir, y se dice
  with v as (update public.hor_turnos t set empleado_id = null, version = version + 1, ultimo_op = null, por = auth.uid(), en = now()
               from public.employees e, public.hor_puestos p where e.id = t.empleado_id and p.id = t.puesto_id and t.semana_id = s.id and t.dia >= public._hor_hoy()
                and not public._hor_empleado_vale(p_local, e.id)
             returning e.full_name, e.is_active, t.dia, p.nombre, t.entrada, t.salida)
  select coalesce(jsonb_agg(jsonb_build_object('nombre', full_name, 'por', case when is_active then 'otro_local' else 'baja' end, 'dia', dia, 'puesto', nombre,
           'entrada', to_char(entrada, 'HH24:MI'), 'salida', to_char(salida, 'HH24:MI')) order by dia, entrada, nombre), '[]'::jsonb) into v_vac from v;
  if not exists (select 1 from public.hor_turnos where semana_id = s.id and empleado_id is not null) then
    raise exception 'no hay ningún turno cubierto' using errcode = 'P0001', detail = 'vacia';
  end if;
  v_av := public._hor_avisos(s.id);
  if v_av <> '[]'::jsonb and (v_motivo is null or length(v_motivo) not between 3 and 300) then
    raise exception 'hay avisos: escribí el motivo para publicar igual' using errcode = 'P0001', detail = 'falta_motivo';
  end if;
  update public.hor_semanas set estado = 'publicada', publicada_por = auth.uid(), publicada_en = now(), revision = revision + 1 where id = s.id;
  insert into public.hor_cambios (semana_id, accion, avisos, motivo, por)
  values (s.id, 'publicar', nullif(v_av, '[]'::jsonb), case when v_av <> '[]'::jsonb then v_motivo end, auth.uid());
  return public.hor_semana(p_local, p_lunes) || jsonb_build_object('ya_estaba', false, 'vaciados', v_vac);
end $$;

-- ── 7. Curva de venta por hora: porcentaje del día, por día de la semana, últimas 8 semanas. Lo cobrado antes de las 5 es del día anterior ──
create function public.hor_curva(p_local text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_hoy date := public._hor_hoy();
begin
  if coalesce(public._hor_acceso(p_local), '') not in ('edita', 'lee') then raise exception 'sin acceso a la curva de este local' using errcode = '42501'; end if;
  return (with h as (
      select ((x->>0)::date - case when (x->>1)::int < 5 then 1 else 0 end) as dia, (x->>1)::int as hora, (x->>2)::numeric as v
        from jsonb_array_elements(public.pos_ventas_tiempos(p_local, v_hoy - 56, v_hoy - 1)->'horas') x),
    g as (select extract(isodow from dia)::int as dow, least(greatest(case when hora < 5 then 23 else hora end, 11), 23) as hora, sum(v) as v
            from h where dia >= v_hoy - 56 group by 1, 2),
    p as (select dow, hora, round(100 * v / nullif(sum(v) over (partition by dow), 0)) as pct from g)
    select jsonb_build_object('semanas', 8, 'dias', coalesce((select jsonb_object_agg(dow, horas) from
             (select dow, jsonb_object_agg(hora, pct) as horas from p where pct is not null group by dow) q), '{}'::jsonb)));
end $$;

-- ── 8. Ajustes: puestos, plantillas y quién cubre qué ──
create function public.hor_ajustes(p_local text) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_acc text := public._hor_acceso(p_local);
begin
  if v_acc is null or v_acc not in ('edita', 'lee') then raise exception 'sin acceso a las plantillas de este local' using errcode = '42501'; end if;
  return jsonb_build_object('local', p_local, 'acceso', v_acc,
    'puestos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'area', p.area, 'nombre', p.nombre, 'orden', p.orden, 'activo', p.activo) order by p.orden, p.nombre, p.id)
                 from public.hor_puestos p where p.location_id = p_local), '[]'::jsonb),
    'plantillas', coalesce((select jsonb_object_agg(h.temporada, jsonb_build_object('version', h.version, 'max_turnos', h.max_turnos, 'max_dobles', h.max_dobles,
                 'turnos', coalesce((select jsonb_agg(jsonb_build_object('puesto_id', t.puesto_id, 'entrada', to_char(t.entrada, 'HH24:MI'), 'salida', to_char(t.salida, 'HH24:MI'),
                              'tipo', t.tipo, 'cantidades', to_jsonb(t.cantidades)) order by t.orden, t.id)
                              from public.hor_plantilla_turnos t where t.location_id = h.location_id and t.temporada = h.temporada), '[]'::jsonb)))
                 from public.hor_plantillas h where h.location_id = p_local), '{}'::jsonb),
    'personas', public._hor_personas(p_local, null),
    -- de los otros locales que ve quien pregunta, para habilitar a alguien que cubre dos
    'de_otros', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'nombre', e.full_name) order by e.full_name, e.id) from public.employees e
                 where e.is_active and e.location_id is distinct from p_local and public.puede_ver_local_estricto(e.location_id)
                   and not public._hor_empleado_vale(p_local, e.id)), '[]'::jsonb));
end $$;

create function public.hor_preparar(p_local text) returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._hor_porton(p_local);
  perform public._hor_arrancar(p_local);
  return public.hor_ajustes(p_local);
end $$;

create function public.hor_plantilla_guardar(p_local text, p_temporada text, p_version integer, p_turnos jsonb, p_max_turnos integer, p_max_dobles integer)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v integer;
begin
  perform public._hor_porton(p_local);
  select version into v from public.hor_plantillas where location_id = p_local and temporada = p_temporada for update;
  if not found then raise exception 'esa plantilla no existe' using errcode = '22023'; end if;
  if v is distinct from p_version then raise exception 'otra persona cambió la plantilla: volvé a abrirla' using errcode = 'P0001', detail = 'cambio'; end if;
  if p_turnos is null or jsonb_typeof(p_turnos) <> 'array' or jsonb_array_length(p_turnos) > 40 then raise exception 'faltan los turnos' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_turnos) x where not exists (
       select 1 from public.hor_puestos p where p.id = (x->>'puesto_id')::uuid and p.location_id = p_local)) then
    raise exception 'un puesto no es de este local' using errcode = '22023';
  end if;
  delete from public.hor_plantilla_turnos where location_id = p_local and temporada = p_temporada;
  insert into public.hor_plantilla_turnos (location_id, temporada, puesto_id, entrada, salida, tipo, cantidades, orden)
  select p_local, p_temporada, (x->>'puesto_id')::uuid, (x->>'entrada')::time, (x->>'salida')::time, coalesce(x->>'tipo', 'normal'),
         (select array_agg(c::smallint order by i) from jsonb_array_elements_text(x->'cantidades') with ordinality q(c, i)), k::int
    from jsonb_array_elements(p_turnos) with ordinality y(x, k);
  update public.hor_plantillas set version = version + 1, max_turnos = p_max_turnos, max_dobles = p_max_dobles, por = auth.uid(), en = now()
   where location_id = p_local and temporada = p_temporada;
  return public.hor_ajustes(p_local);
end $$;

create function public.hor_puesto_guardar(p_local text, p_puesto uuid, p_nombre text, p_area text, p_activo boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform public._hor_porton(p_local);
  if p_puesto is null then
    insert into public.hor_puestos (location_id, area, nombre, orden, por)
    values (p_local, p_area, btrim(p_nombre), coalesce((select max(orden) from public.hor_puestos where location_id = p_local), 0) + 10, auth.uid());
  else
    update public.hor_puestos set nombre = btrim(p_nombre), area = p_area, activo = coalesce(p_activo, true), por = auth.uid(), en = now()
     where id = p_puesto and location_id = p_local;
    if not found then raise exception 'ese puesto no es de este local' using errcode = '22023'; end if;
  end if;
  return public.hor_ajustes(p_local);
end $$;

-- Sin ningún puesto marcado vale lo que dice su rol (y alguien de otro local deja de figurar acá)
create function public.hor_empleado_puestos_guardar(p_local text, p_empleado uuid, p_puestos uuid[])
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_puestos uuid[] := coalesce(p_puestos, '{}');
begin
  perform public._hor_porton(p_local);
  if not exists (select 1 from public.employees e where e.id = p_empleado and e.is_active
                   and (e.location_id = p_local or public.puede_ver_local_estricto(e.location_id) or public._hor_empleado_vale(p_local, e.id))) then
    raise exception 'esa persona no está activa o no es de un local que veas' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(v_puestos) x where not exists (select 1 from public.hor_puestos p where p.id = x and p.location_id = p_local and p.activo)) then
    raise exception 'un puesto no es de este local' using errcode = '22023';
  end if;
  delete from public.empleado_puestos ep using public.hor_puestos p where p.id = ep.puesto_id and p.location_id = p_local and ep.empleado_id = p_empleado;
  insert into public.empleado_puestos (empleado_id, puesto_id, por) select distinct p_empleado, x, auth.uid() from unnest(v_puestos) x;
  return public.hor_ajustes(p_local);
end $$;

-- ── 9. Permisos: anon nada; authenticated, solo las de la app ──
do $perm$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace
             and (p.proname like 'hor\_%' or p.proname like '\_hor\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname like 'hor\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $perm$;

comment on table public.hor_turnos  is '324: un turno planificado. dia = el día en que abre; salida <= entrada termina al día siguiente; empleado vacío = sin cubrir. Solo por funciones.';
comment on table public.hor_cambios is '324: solo inserta. Publicaciones con sus avisos y cada cambio después de publicar, con quién, cuándo y motivo.';
comment on function public.hor_curva(text) is '324: venta por hora en porcentaje del día (últimas 8 semanas). Nunca colones. Owner, contador y manager de su local.';

commit;
