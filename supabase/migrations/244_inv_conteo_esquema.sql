-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 244 · Inventario: conteo físico (C1) — esquema y funciones, Barra y Cocina, sin UI     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec que manda: SPEC-recetas-inventario-2026-12-10 §3, §4.2, §7.1 fila C1, §10 (decididas y precisiones del dueño)
-- y el contrato C-7 de la spec del 5-dic: el conteo es una OBSERVACIÓN (nunca una fila del ledger), por LUGAR, vacío no
-- es cero, un parcial no ancla, quien contó no aprueba (I16) y stock = último conteo completo APROBADO + flujos posteriores.
--
-- Decisiones del dueño que esta migración aplica (10-dic):
--   · D-G22-2: se cuenta a la APERTURA. Un flujo (compra / NC) del día del conteo queda DESPUÉS del conteo.
--   · D-G22-3: aprueba owner o manager del local que NO contó ese lugar (ni como sesión ni como nombre elegido).
--   · D-A6: stock negativo se devuelve marcado («negativo»: true) para Pendientes; nunca bloquea.
--   · D-RI-2: el aparato sin sesión recibe nombre, unidad, orden y una BANDA por producto (⅓ y ×3 del último conteo
--     aprobado de ese producto en ese lugar); «la vez pasada» solo cuando el valor tecleado cae fuera de la banda.
--     Nunca stock, costo ni proveedor (no se piden al servidor: la respuesta no los trae).
--   · Precisiones 3 y 4: Barra Y Cocina desde el arranque; lugares y orden los configura el «Jefe de Barra» / «Jefe de
--     Cocina» (marca del owner en la ficha del empleado; no es un rol nuevo), cada uno solo su área; owner y manager
--     del local también. Multi-local siempre: todo lleva location_id y ninguna función usa un local por defecto.
--
-- Decisiones propias (van al PR):
--   · `inv_productos.receta_id` NO entra acá: queda para R5. No existe todavía `inv_recetas` (la FK no tendría a dónde
--     apuntar) y un uuid suelto sería un contrato sin dueño. Una preparación de la casa se cuenta como cualquier fila de
--     inv_productos (D-RI-4); la marca «prep» llega con R5. inv_productos no se toca.
--   · Un producto se cuenta en UN área por local (la de sus lugares): `inv_lugar_productos` rechaza ponerlo en un lugar
--     de otra área. Así el stock es por producto y la compra no hay que repartirla entre áreas.
--   · La lista de nombres del aparato: empleados activos DE ESE LOCAL (ver «empleados por local»); nombre + inicial.
--   · Envío «completo» al que le faltan productos del lugar (catálogo viejo en un aparato sin señal): se guarda como
--     «parcial» y la respuesta lo dice. Un producto que ya no está en el lugar, en cambio, se rechaza con su motivo
--     (el aparato no pierde lo tecleado: actualiza la lista y reenvía).
--   · Credencial del aparato: vence a los 180 días (se re-habilita dos veces al año, un código de 10 minutos) y a los
--     35 días sin uso (el conteo es semanal: un aparato que no contó en un mes está perdido o guardado). No rota sola:
--     rotar obliga a un gerente a re-habilitar cada vez, y la tablet está fija en el local; la pérdida se cubre con
--     «Revocar» (al instante) y con la inactividad.
--   · Tope de activación: el código no identifica a quien adivina, así que el tope es por ventana y global: 20 fallos
--     en 15 minutos frenan TODA activación hasta que pasen (32⁸ códigos: adivinar es inviable). Riesgo aceptado: alguien
--     sin código puede demorar 15 minutos una habilitación legítima.
--   · Fecha del conteo: la pone la base, calendario lunes y día 1 (la última fecha que ya llegó, según la hora CR del
--     envío). Después del cierre del día siguiente a esa fecha no se acepta (B9). Antes del «arranque» del área, tampoco.
--   · Área anclada en una fecha = TODOS los lugares vigentes del área esa fecha tienen un envío completo, vigente y
--     aprobado. Un área sin lugares nunca ancla. Lugar vigente en F: creado antes del cierre de F+1 (CR) y sin baja
--     antes de F 00:00 CR.
--   · Flujos del stock: `inv_movimientos` vigentes de tipo compra y nc (la NC ya trae cantidad negativa). Momento:
--     día CR de `recibido_en` si existe; si no, `fecha` de emisión. Un tipo de movimiento que esta función no conoce
--     (merma o traspaso, cuando lleguen con C5) deja ese producto «sin_regla» y stock null: nunca un cero inventado.
--     Compras «a_confirmar» no suman; se cuentan aparte para que no se lea como faltante.
--   · Contador: lee stock y conteos (gerencia, decisión del 25-nov) pero no configura lugares ni aprueba (el dueño
--     nombró owner, manager y jefes).
--
-- Ronda 2 (verificador independiente + decisiones del dueño, 10-dic):
--   · Locales ESTRICTOS (D-G28-3): sin local asignado = ningún local. Funciones nuevas y genéricas
--     `mis_locales_estricto()` / `puede_ver_local_estricto(local)` (owner y contador activos: todos; otro rol activo:
--     solo sus filas de profile_locations; inactivo o sin sesión: ninguno). Misma regla que club_mis_locales (243),
--     pero sin depender del Club ni de la 243; mis_locales/puede_ver_local de la 091 NO se tocan.
--   · Empleados POR LOCAL (decisión del dueño): columna nueva `employees.location_id`. Local de un empleado = esa
--     columna; si está vacía, los locales de su perfil. La migración carga «santa-teresa» a los activos sin ninguno de
--     los dos (prod 10-dic: 8 de 12), con guarda de conteo EXACTO (si no da, se para sin tocar nada).
--   · El envío acepta SOLO productos activos asignados a ese lugar (antes: cualquier producto del local).
--   · I16 desde el aparato: aceptado por el dueño; la lectura de revisión (`inv_conteo_revision`) y la respuesta de
--     aprobar muestran quién habilitó el aparato y cuándo.
--   · Activar aparato: tope de 20 intentos fallidos cada 15 minutos (todos los locales). Credencial: vence a los 180
--     días y por 35 días sin uso (ver «decisiones propias»).
--
-- No toca: Caja (cash_movements, I5), sagrados, Bandeja, fe_*, inv_productos, inv_movimientos (solo lectura), profiles,
-- mis_locales/puede_ver_local (091) ni ninguna función o política existente. De employees: SOLO agrega location_id y lo
-- carga como se dice arriba. anon: ninguna tabla; solo las cuatro funciones del aparato, que sin credencial válida no
-- devuelven nada.
-- Vuelta atrás: scripts/sql/244_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/244_pruebas.sql (+ .py).

-- ── 0. Guarda: lo que se lee existe con la forma esperada; lo nuevo no existe ───────────────────────────────────────
do $guarda244$
begin
  if to_regprocedure('public.get_my_role()') is null or to_regprocedure('public.puede_ver_local(text)') is null
     or to_regprocedure('public.mis_locales()') is null then
    raise exception '244: faltan get_my_role / puede_ver_local / mis_locales (091): se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_productos'
        and column_name in ('id', 'location_id', 'nombre', 'unidad', 'area', 'activo', 'inventariable')) <> 7 then
    raise exception '244: inv_productos no tiene la forma de la 208/222: se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_movimientos'
        and column_name in ('location_id', 'tipo', 'producto_id', 'cantidad', 'fecha', 'recibido_en', 'estado')) <> 7 then
    raise exception '244: inv_movimientos no tiene la forma de la 208: se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'employees'
        and column_name in ('id', 'full_name', 'profile_id', 'is_active')) <> 4
     or to_regclass('public.profile_locations') is null or to_regclass('public.locations') is null then
    raise exception '244: employees / profile_locations / locations sin la forma esperada: se para sin tocar nada';
  end if;
  if to_regprocedure('public.mis_locales_estricto()') is not null
     or to_regprocedure('public.puede_ver_local_estricto(text)') is not null then
    raise exception '244: mis_locales_estricto / puede_ver_local_estricto ya existen: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'employees'
               and column_name = 'location_id' and data_type <> 'text') then
    raise exception '244: employees.location_id existe con otro tipo: se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_stock(text,text,date)') is not null
     or to_regprocedure('public.inv_aparato_catalogo(text,text)') is not null
     or to_regprocedure('public.inv_conteo_aprobar(uuid)') is not null then
    raise exception '244: las funciones de la 244 ya existen: se para sin tocar nada';
  end if;
  -- las tablas pueden existir SOLO si las dejó la vuelta atrás (tenían datos de personas) y con la misma forma
  if to_regclass('public.inv_conteo_envios') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_conteo_envios') <> 15 then
    raise exception '244: public.inv_conteo_envios existe con otra forma: se para sin tocar nada';
  end if;
  if to_regclass('public.inv_lugares') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_lugares') <> 11 then
    raise exception '244: public.inv_lugares existe con otra forma: se para sin tocar nada';
  end if;
end $guarda244$;

-- ── 0b. Locales estrictos (D-G28-3): sin local asignado, ninguno ──────────────────────────────────────────────────
create function public.mis_locales_estricto()
returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when (select public.get_my_role()) is null then array[]::text[]
    when (select public.get_my_role())::text in ('owner', 'contador')
      then coalesce((select array_agg(l.id order by l.id) from public.locations l), array[]::text[])
    else coalesce((select array_agg(pl.location_id order by pl.location_id) from public.profile_locations pl
                    where pl.profile_id = auth.uid()), array[]::text[])
  end
$$;
create function public.puede_ver_local_estricto(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_local is not null and p_local = any (public.mis_locales_estricto())
$$;
revoke all on function public.mis_locales_estricto() from public, anon;
revoke all on function public.puede_ver_local_estricto(text) from public, anon;
grant execute on function public.mis_locales_estricto() to authenticated;
grant execute on function public.puede_ver_local_estricto(text) to authenticated;

-- ── 0c. Empleados por local (decisión del dueño, 10-dic) ─────────────────────────────────────────────────────────────
alter table public.employees add column if not exists location_id text references public.locations (id);
create index if not exists employees_location_idx on public.employees (location_id) where location_id is not null;
-- Carga: activos sin local (ni columna ni local por perfil) → santa-teresa. Conteo EXACTO medido en prod (10-dic): 8.
-- Una prueba en otra base fija su propio conteo con «satori.m244_sin_local» antes de aplicar; en prod no se fija.
do $carga244$
declare v_n int; v_esp int := coalesce(nullif(current_setting('satori.m244_sin_local', true), '')::int, 8);
begin
  select count(*) into v_n from public.employees e
   where e.is_active and e.location_id is null
     and not exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id);
  if v_n <> v_esp then
    raise exception '244: hay % empleados activos sin local y se esperaban %: se para sin tocar nada (re-medir y re-firmar)', v_n, v_esp;
  end if;
  if v_n > 0 and not exists (select 1 from public.locations where id = 'santa-teresa') then
    raise exception '244: no existe el local santa-teresa: se para sin tocar nada';
  end if;
  update public.employees e set location_id = 'santa-teresa'
   where e.is_active and e.location_id is null
     and not exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id);
end $carga244$;

-- ── 1. Tablas ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- Área habilitada para contar en un local, con su fecha de arranque (antes no entra ningún conteo real).
create table if not exists public.inv_conteo_areas (
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  arranque      date        not null,
  activo        boolean     not null default true,
  por           uuid        not null,
  en            timestamptz not null default now(),
  primary key (location_id, area)
);

-- Marca «Jefe de Barra» / «Jefe de Cocina» (casilla en la ficha del empleado; la marca el owner). Solo inserción con
-- vigente: una baja deja la fila con vigente = false, quién y cuándo.
create table if not exists public.inv_jefes_area (
  id            uuid        primary key default gen_random_uuid(),
  employee_id   uuid        not null references public.employees (id),
  location_id   text        not null references public.locations (id),
  area          text        not null check (area in ('barra', 'cocina')),
  vigente       boolean     not null default true,
  marcado_por   uuid        not null,
  marcado_en    timestamptz not null default now(),
  baja_por      uuid,
  baja_en       timestamptz
);
create unique index if not exists inv_jefes_area_vigente_uq on public.inv_jefes_area (employee_id, location_id, area) where vigente;

-- Lugar de guardado (estantería, heladera, bodega) de un área de un local, con su orden en el recorrido.
create table if not exists public.inv_lugares (
  id              uuid        primary key default gen_random_uuid(),
  location_id     text        not null references public.locations (id),
  area            text        not null check (area in ('barra', 'cocina')),
  nombre          text        not null check (length(btrim(nombre)) between 1 and 60),
  orden           integer     not null default 0,
  creado_por      uuid        not null,
  creado_en       timestamptz not null default now(),
  actualizado_por uuid,
  actualizado_en  timestamptz,
  baja_por        uuid,
  baja_en         timestamptz
);
create unique index if not exists inv_lugares_nombre_uq on public.inv_lugares (location_id, area, lower(btrim(nombre))) where baja_en is null;
create index if not exists inv_lugares_local_area_idx on public.inv_lugares (location_id, area);

-- Qué productos hay en cada lugar y en qué orden (el de la estantería). Solo inserción con «activo».
create table if not exists public.inv_producto_lugar (
  id            uuid        primary key default gen_random_uuid(),
  location_id   text        not null references public.locations (id),
  lugar_id      uuid        not null references public.inv_lugares (id),
  producto_id   uuid        not null references public.inv_productos (id),
  orden         integer     not null,
  activo        boolean     not null default true,
  por           uuid        not null,
  en            timestamptz not null default now(),
  baja_por      uuid,
  baja_en       timestamptz
);
create unique index if not exists inv_producto_lugar_activo_uq on public.inv_producto_lugar (lugar_id, producto_id) where activo;
create index if not exists inv_producto_lugar_producto_idx on public.inv_producto_lugar (producto_id) where activo;

-- Aparato habilitado (tablet o celular sin sesión). La base guarda solo la huella (sha256) de su credencial.
create table if not exists public.inv_dispositivos (
  id              uuid        primary key default gen_random_uuid(),
  location_id     text        not null references public.locations (id),
  nombre          text        not null check (length(btrim(nombre)) between 1 and 40),
  areas           text[]      not null check (areas <@ array['barra', 'cocina'] and cardinality(areas) between 1 and 2),
  huella          text        not null unique,
  habilitado_por  uuid        not null,
  habilitado_en   timestamptz not null default now(),
  ultimo_uso      timestamptz,
  vence_en        timestamptz not null default now() + interval '180 days',
  revocado_por    uuid,
  revocado_en     timestamptz
);

-- Intentos de activación (para el tope). Solo lo escribe inv_aparato_activar; nadie lo lee.
create table if not exists public.inv_aparato_intentos (
  id   bigserial   primary key,
  en   timestamptz not null default now(),
  ok   boolean     not null
);
create index if not exists inv_aparato_intentos_en_idx on public.inv_aparato_intentos (en) where not ok;

-- Código de un solo uso para habilitar un aparato (vence a los 10 minutos; se guarda solo su huella).
create table if not exists public.inv_dispositivo_codigos (
  id              uuid        primary key default gen_random_uuid(),
  location_id     text        not null references public.locations (id),
  nombre          text        not null,
  areas           text[]      not null,
  huella          text        not null unique,
  creado_por      uuid        not null,
  creado_en       timestamptz not null default now(),
  vence_en        timestamptz not null,
  usado_en        timestamptz,
  dispositivo_id  uuid        references public.inv_dispositivos (id)
);

-- Un envío = un lugar contado por una persona en una fecha del calendario. El id lo pone el aparato (reintento seguro).
create table if not exists public.inv_conteo_envios (
  id              uuid        primary key,
  location_id     text        not null references public.locations (id),
  area            text        not null check (area in ('barra', 'cocina')),
  lugar_id        uuid        not null references public.inv_lugares (id),
  fecha_conteo    date        not null,
  empleado_id     uuid        not null references public.employees (id),
  dispositivo_id  uuid        references public.inv_dispositivos (id),
  perfil_id       uuid,
  tipo            text        not null check (tipo in ('completo', 'parcial', 'prueba')),
  estado          text        not null default 'vigente' check (estado in ('vigente', 'reemplazado')),
  enviado_en      timestamptz not null,
  recibido_en     timestamptz not null default now(),
  reemplazado_por uuid,
  aprobado_por    uuid,
  aprobado_en     timestamptz,
  check (dispositivo_id is not null or perfil_id is not null),
  check (aprobado_por is null or tipo = 'completo')
);
-- «vale el último»: un solo envío vigente (no de prueba) por lugar y fecha
create unique index if not exists inv_conteo_envios_vigente_uq on public.inv_conteo_envios (lugar_id, fecha_conteo)
  where estado = 'vigente' and tipo <> 'prueba';
create index if not exists inv_conteo_envios_area_idx on public.inv_conteo_envios (location_id, area, fecha_conteo);

-- Línea: un producto con un número (vacío no es cero: lo vacío no se manda). Sin costo.
create table if not exists public.inv_conteo_lineas (
  envio_id            uuid        not null references public.inv_conteo_envios (id),
  producto_id         uuid        not null references public.inv_productos (id),
  cantidad            numeric     not null check (cantidad >= 0 and cantidad < 1000000),
  cerradas            numeric     check (cerradas is null or (cerradas >= 0 and cerradas = trunc(cerradas))),
  fraccion            numeric     check (fraccion is null or fraccion in (0, 0.25, 0.5, 0.75)),
  gramos_confirmado   boolean     not null default false,
  fuera_banda         boolean     not null default false,
  fuera_confirmado    boolean     not null default false,
  primary key (envio_id, producto_id),
  check (fraccion is null or cantidad = coalesce(cerradas, 0) + fraccion)
);
create index if not exists inv_conteo_lineas_producto_idx on public.inv_conteo_lineas (producto_id);

-- ── 2. RLS: lectura de gerencia por local (como la 208); escritura SOLO por las funciones; anon nada ───────────────
do $rls244$
declare t text;
begin
  foreach t in array array['inv_conteo_areas', 'inv_jefes_area', 'inv_lugares', 'inv_producto_lugar',
                           'inv_dispositivos', 'inv_dispositivo_codigos', 'inv_conteo_envios', 'inv_conteo_lineas',
                           'inv_aparato_intentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
  foreach t in array array['inv_conteo_areas', 'inv_jefes_area', 'inv_lugares', 'inv_producto_lugar', 'inv_conteo_envios'] loop
    execute format('drop policy if exists %I on public.%I', t || '_leer', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ('
      '(select public.get_my_role()) in (''owner'', ''contador'') '
      'or ((select public.get_my_role()) = ''manager'' and public.puede_ver_local_estricto(location_id)))', t || '_leer', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $rls244$;
drop policy if exists inv_conteo_lineas_leer on public.inv_conteo_lineas;
create policy inv_conteo_lineas_leer on public.inv_conteo_lineas for select to authenticated using (
  exists (select 1 from public.inv_conteo_envios e where e.id = envio_id
           and ((select public.get_my_role()) in ('owner', 'contador')
                or ((select public.get_my_role()) = 'manager' and public.puede_ver_local_estricto(e.location_id)))));
grant select on table public.inv_conteo_lineas to authenticated;
-- inv_dispositivos, inv_dispositivo_codigos e inv_aparato_intentos: sin grant (la huella no se lee nunca); lista por inv_aparatos().

-- ── 3. Ayudantes internos (sin EXECUTE para nadie) ─────────────────────────────────────────────────────────────────
-- Calendario del conteo: la última fecha (lunes o día 1) que ya llegó.
create function public._inv_conteo_fecha(p_dia date)
returns date language sql immutable set search_path = public, pg_temp as $$
  select greatest(p_dia - (extract(isodow from p_dia)::int - 1), date_trunc('month', p_dia)::date)
$$;

create function public._inv_hoy_cr()
returns date language sql stable set search_path = public, pg_temp as $$
  select (now() at time zone 'America/Costa_Rica')::date
$$;

-- owner / contador: todos los locales; manager: los suyos. Sesión inactiva o sin sesión: no.
create function public._inv_conteo_gerencia(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case (select public.get_my_role())::text
           when 'owner' then true when 'contador' then true
           when 'manager' then p_local is not null and public.puede_ver_local_estricto(p_local)
           else false end
$$;

-- ¿Puede configurar lugares y orden de ESTA área de ESTE local? owner; manager del local; jefe vigente de esa área y
-- ese local (empleado activo con el perfil de la sesión, sesión activa y local visible).
create function public._inv_puede_configurar(p_local text, p_area text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when (select public.get_my_role()) is null or p_local is null or p_area is null then false
    when (select public.get_my_role())::text = 'owner' then true
    when (select public.get_my_role())::text = 'manager' then public.puede_ver_local_estricto(p_local)
    else public.puede_ver_local_estricto(p_local) and exists (
      select 1 from public.inv_jefes_area j join public.employees e on e.id = j.employee_id
       where j.vigente and j.location_id = p_local and j.area = p_area
         and e.is_active and e.profile_id = auth.uid())
  end
$$;

-- ¿Puede contar con sesión en este local? Todo rol activo menos proveedor, en sus locales.
create function public._inv_puede_contar(p_local text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (select public.get_my_role()) is not null and (select public.get_my_role())::text <> 'proveedor'
     and p_local is not null and public.puede_ver_local_estricto(p_local)
$$;

-- Aparato por credencial (no revocado). Sin credencial válida: 42501. Marca el último uso.
create function public._inv_aparato(p_credencial text)
returns public.inv_dispositivos language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos;
begin
  if p_credencial is null or length(p_credencial) < 32 then
    raise exception 'este aparato no está habilitado: avisá al gerente' using errcode = '42501';
  end if;
  select * into d from public.inv_dispositivos
   where huella = encode(sha256(convert_to(p_credencial, 'UTF8')), 'hex') and revocado_en is null
     and vence_en > now() and coalesce(ultimo_uso, habilitado_en) > now() - interval '35 days';
  if not found then
    raise exception 'este aparato no está habilitado: avisá al gerente' using errcode = '42501';
  end if;
  update public.inv_dispositivos set ultimo_uso = now() where id = d.id;
  return d;
end $$;

-- Nombres para elegir quién cuenta: nombre + inicial del apellido. Ver «decisiones propias» arriba.
create function public._inv_conteo_empleados(p_local text)
returns table (id uuid, nombre text) language sql stable security definer set search_path = public, pg_temp as $$
  select e.id,
         split_part(btrim(e.full_name), ' ', 1)
           || coalesce(' ' || nullif(left(split_part(btrim(e.full_name), ' ', 2), 1), '') || '.', '')
    from public.employees e
   where e.is_active and p_local is not null
     and (e.location_id = p_local
          or (e.location_id is null
              and exists (select 1 from public.profile_locations pl where pl.profile_id = e.profile_id and pl.location_id = p_local)))
   order by 2, 1
$$;

-- Banda del aparato para un producto en un lugar: del último conteo APROBADO de ese producto en ese lugar.
-- Sin historia o con 0 la vez pasada: sin banda (no pregunta).
create function public._inv_banda(p_lugar uuid, p_producto uuid)
returns table (minimo numeric, maximo numeric, fecha date, cantidad numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select case when l.cantidad > 0 then round(l.cantidad / 3, 3) end,
         case when l.cantidad > 0 then round(l.cantidad * 3, 3) end,
         e.fecha_conteo, l.cantidad
    from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
   where e.lugar_id = p_lugar and l.producto_id = p_producto
     and e.estado = 'vigente' and e.tipo = 'completo' and e.aprobado_en is not null
   order by e.fecha_conteo desc, e.aprobado_en desc
   limit 1
$$;

-- Catálogo para contar (aparato o sesión): SOLO nombre, unidad, orden y banda. Ni stock, ni costo, ni proveedor.
create function public._inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  a public.inv_conteo_areas;
  v_hoy date := public._inv_hoy_cr();
  v_fecha date := public._inv_conteo_fecha(public._inv_hoy_cr());
begin
  select * into a from public.inv_conteo_areas where location_id = p_local and area = p_area and activo;
  if not found then
    raise exception 'el área % no está habilitada para contar en este local', p_area using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'local', p_local, 'area', p_area, 'hoy', v_hoy, 'fecha_conteo', v_fecha,
    'abierta', v_fecha >= a.arranque and v_hoy <= v_fecha + 1,
    'empleados', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.nombre, x.id)
                             from public._inv_conteo_empleados(p_local) x), '[]'::jsonb),
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null)
                           from public.inv_conteo_envios e
                          where e.lugar_id = lg.id and e.fecha_conteo = v_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'),
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                     'banda_min', b.minimo, 'banda_max', b.maximo)
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                   left join lateral public._inv_banda(lg.id, p.id) b on true
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

-- Guardar un envío (aparato o sesión). Reintento seguro por id; «vale el último» por lugar y fecha.
create function public._inv_conteo_guardar(p_local text, p_areas text[], p_dispositivo uuid, p_perfil uuid, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_lugar public.inv_lugares;
  v_area public.inv_conteo_areas;
  v_tipo text := coalesce(p_envio->>'tipo', 'completo');
  v_emp uuid;
  v_enviado timestamptz;
  v_fecha date;
  v_prev uuid;
  v_faltan int;
  v_previo public.inv_conteo_envios;
  v_lin jsonb;
  v_cant numeric;
  v_prod uuid;
  b record;
begin
  begin
    v_id := (p_envio->>'id')::uuid;
    v_emp := (p_envio->>'empleado_id')::uuid;
    v_enviado := coalesce((p_envio->>'enviado_en')::timestamptz, now());
  exception when others then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_id is null or v_emp is null or jsonb_typeof(p_envio->'lineas') is distinct from 'array' then
    raise exception 'envío incompleto: falta id, empleado o líneas' using errcode = '22023';
  end if;
  if v_tipo not in ('completo', 'parcial', 'prueba') then
    raise exception 'tipo de envío desconocido: %', v_tipo using errcode = '22023';
  end if;

  -- reintento: el mismo id ya entró → se devuelve lo guardado, sin duplicar
  select * into v_previo from public.inv_conteo_envios where id = v_id;
  if found then
    if v_previo.location_id <> p_local or v_previo.lugar_id is distinct from (p_envio->>'lugar_id')::uuid then
      raise exception 'ese id de envío ya se usó para otro lugar' using errcode = '23505';
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo);
  end if;

  select * into v_lugar from public.inv_lugares where id = (p_envio->>'lugar_id')::uuid for update;
  if not found or v_lugar.location_id <> p_local or v_lugar.baja_en is not null then
    raise exception 'el lugar no existe en este local' using errcode = '42501';
  end if;
  if not (v_lugar.area = any (p_areas)) then
    raise exception 'este aparato no está habilitado para el área %', v_lugar.area using errcode = '42501';
  end if;
  select * into v_area from public.inv_conteo_areas where location_id = p_local and area = v_lugar.area and activo;
  if not found then
    raise exception 'el área % no está habilitada para contar en este local', v_lugar.area using errcode = 'P0001';
  end if;
  if not exists (select 1 from public._inv_conteo_empleados(p_local) x where x.id = v_emp) then
    raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
  end if;

  if v_enviado > now() + interval '5 minutes' then v_enviado := now(); end if;
  v_fecha := public._inv_conteo_fecha((v_enviado at time zone 'America/Costa_Rica')::date);
  if public._inv_hoy_cr() > v_fecha + 1 then
    raise exception 'la fecha de conteo % ya cerró (se puede enviar hasta el día siguiente)', v_fecha using errcode = 'P0001';
  end if;
  if v_tipo <> 'prueba' and v_fecha < v_area.arranque then
    raise exception 'antes del arranque del área (%) no entra ningún conteo', v_area.arranque using errcode = 'P0001';
  end if;

  -- líneas: producto activo asignado a ESTE lugar, número legible; vacío no se manda (no es cero)
  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    begin
      v_prod := (v_lin->>'producto_id')::uuid;
      v_cant := (v_lin->>'cantidad')::numeric;
    exception when others then
      raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
    end;
    if v_prod is null or v_cant is null then
      raise exception 'una línea viene vacía: vacío no es cero, no se manda' using errcode = '22023';
    end if;
    if not exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                    where pl.lugar_id = v_lugar.id and pl.producto_id = v_prod and pl.activo and p.activo
                      and p.location_id = p_local) then
      raise exception 'un producto no está en este lugar: actualizá la lista y volvé a enviar' using errcode = '22023';
    end if;
  end loop;

  -- completo al que le faltan productos del lugar → se guarda como parcial (nada se pierde; un parcial no ancla)
  select count(*) into v_faltan
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = v_lugar.id and pl.activo and p.activo
     and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id);
  if v_tipo = 'completo' and v_faltan > 0 then v_tipo := 'parcial'; end if;

  if v_tipo <> 'prueba' then
    update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = v_id
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
    returning id into v_prev;
  end if;

  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id,
                                        perfil_id, tipo, enviado_en)
  values (v_id, p_local, v_lugar.area, v_lugar.id, v_fecha, v_emp, p_dispositivo, p_perfil, v_tipo, v_enviado);

  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    v_prod := (v_lin->>'producto_id')::uuid;
    v_cant := (v_lin->>'cantidad')::numeric;
    select * into b from public._inv_banda(v_lugar.id, v_prod);
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado)
    values (v_id, v_prod, v_cant, (v_lin->>'cerradas')::numeric, (v_lin->>'fraccion')::numeric,
            coalesce((v_lin->>'gramos_confirmado')::boolean, false),
            coalesce(b.minimo is not null and (v_cant < b.minimo or v_cant > b.maximo), false),
            coalesce((v_lin->>'fuera_confirmado')::boolean, false));
  end loop;

  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', v_tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                            'faltan', v_faltan, 'reemplazo_a', v_prev);
end $$;

-- Fechas en que un área quedó ANCLADA (todos sus lugares vigentes esa fecha con envío completo, vigente y aprobado).
create function public._inv_anclas(p_local text, p_area text, p_hasta date)
returns table (fecha date) language sql stable security definer set search_path = public, pg_temp as $$
  with f as (
    select distinct e.fecha_conteo as fecha from public.inv_conteo_envios e
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo <= p_hasta
       and e.estado = 'vigente' and e.tipo = 'completo' and e.aprobado_en is not null)
  select f.fecha from f
   where exists (select 1 from public.inv_lugares lg
                  where lg.location_id = p_local and lg.area = p_area
                    and lg.creado_en < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
                    and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica')))
     and not exists (
       select 1 from public.inv_lugares lg
        where lg.location_id = p_local and lg.area = p_area
          and lg.creado_en < ((f.fecha + 2)::timestamp at time zone 'America/Costa_Rica')
          and (lg.baja_en is null or lg.baja_en >= (f.fecha::timestamp at time zone 'America/Costa_Rica'))
          and not exists (select 1 from public.inv_conteo_envios e
                           where e.lugar_id = lg.id and e.fecha_conteo = f.fecha and e.estado = 'vigente'
                             and e.tipo = 'completo' and e.aprobado_en is not null))
$$;

do $acl_internas$
declare f text;
begin
  foreach f in array array['public._inv_conteo_fecha(date)', 'public._inv_hoy_cr()', 'public._inv_conteo_gerencia(text)',
                           'public._inv_puede_configurar(text,text)', 'public._inv_puede_contar(text)',
                           'public._inv_aparato(text)', 'public._inv_conteo_empleados(text)', 'public._inv_banda(uuid,uuid)',
                           'public._inv_conteo_catalogo(text,text)',
                           'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', 'public._inv_anclas(text,text,date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $acl_internas$;

-- ── 4. Configuración (con sesión) ──────────────────────────────────────────────────────────────────────────────────
-- owner: marca o desmarca «Jefe de Barra» / «Jefe de Cocina» de un empleado en un local.
create function public.inv_jefe_area_marcar(p_empleado uuid, p_local text, p_area text, p_jefe boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'solo el owner marca jefes de área' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') or not exists (select 1 from public.locations where id = p_local) then
    raise exception 'área o local desconocido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.employees where id = p_empleado) then
    raise exception 'empleado desconocido' using errcode = '22023';
  end if;
  update public.inv_jefes_area set vigente = false, baja_por = auth.uid(), baja_en = now()
   where employee_id = p_empleado and location_id = p_local and area = p_area and vigente;
  if p_jefe then
    insert into public.inv_jefes_area (employee_id, location_id, area, marcado_por) values (p_empleado, p_local, p_area, auth.uid());
  end if;
  return jsonb_build_object('empleado', p_empleado, 'local', p_local, 'area', p_area, 'jefe', p_jefe);
end $$;

-- owner o manager del local: habilita un área para contar, con su fecha de arranque.
create function public.inv_conteo_area_configurar(p_local text, p_area text, p_arranque date, p_activo boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(p_local))) then
    raise exception 'solo owner o manager del local' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') or p_arranque is null then
    raise exception 'área o fecha de arranque inválida' using errcode = '22023';
  end if;
  insert into public.inv_conteo_areas (location_id, area, arranque, activo, por) values (p_local, p_area, p_arranque, p_activo, auth.uid())
  on conflict (location_id, area) do update set arranque = excluded.arranque, activo = excluded.activo, por = excluded.por, en = now();
  return jsonb_build_object('local', p_local, 'area', p_area, 'arranque', p_arranque, 'activo', p_activo);
end $$;

-- Crear o renombrar/reordenar un lugar (jefe del área, owner, manager del local).
create function public.inv_lugar_guardar(p_local text, p_area text, p_id uuid, p_nombre text, p_orden integer)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_id uuid;
begin
  if p_id is not null then
    select * into v from public.inv_lugares where id = p_id for update;
    if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
    p_local := v.location_id; p_area := v.area;
  end if;
  if not public._inv_puede_configurar(p_local, p_area) then
    raise exception 'no podés configurar los lugares de % en este local', p_area using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.inv_lugares (location_id, area, nombre, orden, creado_por)
    values (p_local, p_area, btrim(p_nombre), coalesce(p_orden, 0), auth.uid()) returning id into v_id;
    return v_id;
  end if;
  update public.inv_lugares set nombre = btrim(coalesce(p_nombre, nombre)), orden = coalesce(p_orden, orden),
         actualizado_por = auth.uid(), actualizado_en = now()
   where id = p_id;
  return p_id;
end $$;

-- Dar de baja un lugar (sus productos quedan inactivos en él). Los envíos viejos no cambian.
create function public.inv_lugar_baja(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares;
begin
  select * into v from public.inv_lugares where id = p_id for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(v.location_id, v.area) then
    raise exception 'no podés configurar los lugares de % en este local', v.area using errcode = '42501';
  end if;
  update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now() where lugar_id = p_id and activo;
  update public.inv_lugares set baja_por = auth.uid(), baja_en = now() where id = p_id;
end $$;

-- Fija los productos de un lugar y su orden (el del arreglo). Un producto se cuenta en una sola área por local.
create function public.inv_lugar_productos(p_lugar uuid, p_productos uuid[])
returns integer language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v public.inv_lugares; v_n int;
begin
  select * into v from public.inv_lugares where id = p_lugar for update;
  if not found or v.baja_en is not null then raise exception 'lugar desconocido' using errcode = '22023'; end if;
  if not public._inv_puede_configurar(v.location_id, v.area) then
    raise exception 'no podés configurar los lugares de % en este local', v.area using errcode = '42501';
  end if;
  p_productos := coalesce(p_productos, array[]::uuid[]);
  if cardinality(p_productos) <> (select count(distinct x) from unnest(p_productos) x) then
    raise exception 'un producto está repetido en la lista' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_productos) x
              where not exists (select 1 from public.inv_productos p where p.id = x and p.location_id = v.location_id and p.activo)) then
    raise exception 'un producto no es de este local o está inactivo' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_productos) x join public.inv_producto_lugar pl on pl.producto_id = x and pl.activo
               join public.inv_lugares o on o.id = pl.lugar_id
              where o.area <> v.area and o.location_id = v.location_id) then
    raise exception 'un producto ya se cuenta en otra área de este local' using errcode = '23505';
  end if;
  update public.inv_producto_lugar set activo = false, baja_por = auth.uid(), baja_en = now()
   where lugar_id = p_lugar and activo
     and (not (producto_id = any (p_productos))
          or orden <> array_position(p_productos, producto_id));
  insert into public.inv_producto_lugar (location_id, lugar_id, producto_id, orden, por)
  select v.location_id, p_lugar, x, o, auth.uid() from unnest(p_productos) with ordinality u(x, o)
   where not exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = p_lugar and pl.producto_id = x and pl.activo);
  get diagnostics v_n = row_count;
  return cardinality(p_productos);
end $$;

-- Lectura de la configuración (jefe del área, owner, manager del local; contador lee): sin costo ni proveedor.
create function public.inv_lugares(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not (public._inv_puede_configurar(p_local, p_area) or public._inv_conteo_gerencia(p_local)) then
    raise exception 'sin acceso a los lugares de % en este local', p_area using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
             'productos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad,
                                                                        'orden', pl.orden) order by pl.orden, p.nombre)
                                      from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                                     where pl.lugar_id = lg.id and pl.activo), '[]'::jsonb))
           order by lg.orden, lg.nombre)
      from public.inv_lugares lg where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb);
end $$;

-- ── 5. Aparatos: habilitar, listar, revocar (owner o manager del local) ────────────────────────────────────────────
create function public.inv_aparato_codigo(p_local text, p_areas text[], p_nombre text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_codigo text := ''; v_alfa constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_b bytea; i int;
begin
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(p_local))) then
    raise exception 'solo owner o manager del local habilitan aparatos' using errcode = '42501';
  end if;
  if p_areas is null or cardinality(p_areas) = 0 or not (p_areas <@ array['barra', 'cocina'])
     or length(btrim(coalesce(p_nombre, ''))) = 0 then
    raise exception 'áreas o nombre del aparato inválidos' using errcode = '22023';
  end if;
  v_b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  -- bytes 6 y 8 del uuid v4 llevan versión y variante: se usan los otros
  foreach i in array array[0, 1, 2, 3, 4, 5, 9, 10] loop
    v_codigo := v_codigo || substr(v_alfa, (get_byte(v_b, i) % 32) + 1, 1);
  end loop;
  insert into public.inv_dispositivo_codigos (location_id, nombre, areas, huella, creado_por, vence_en)
  values (p_local, btrim(p_nombre), p_areas, encode(sha256(convert_to(v_codigo, 'UTF8')), 'hex'), auth.uid(),
          now() + interval '10 minutes');
  return jsonb_build_object('codigo', v_codigo, 'vence_en', now() + interval '10 minutes');
end $$;

create function public.inv_aparatos(p_local text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(p_local))) then
    raise exception 'solo owner o manager del local' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'nombre', d.nombre, 'areas', d.areas,
                                                       'habilitado_en', d.habilitado_en, 'ultimo_uso', d.ultimo_uso,
                                                       'revocado_en', d.revocado_en) order by d.habilitado_en desc)
                     from public.inv_dispositivos d where d.location_id = p_local), '[]'::jsonb);
end $$;

create function public.inv_aparato_revocar(p_id uuid)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos;
begin
  select * into d from public.inv_dispositivos where id = p_id for update;
  if not found then raise exception 'aparato desconocido' using errcode = '22023'; end if;
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(d.location_id))) then
    raise exception 'solo owner o manager del local' using errcode = '42501';
  end if;
  update public.inv_dispositivos set revocado_por = auth.uid(), revocado_en = now() where id = p_id and revocado_en is null;
end $$;

-- ── 6. Aparato sin sesión (anon): activar con el código, catálogo, «la vez pasada», enviar ───────────────────────────
create function public.inv_aparato_activar(p_codigo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.inv_dispositivo_codigos; v_cred text; v_id uuid;
begin
  -- tope: 20 fallos en 15 minutos frenan toda activación (no se lanza error: el intento fallido tiene que quedar)
  if (select count(*) from public.inv_aparato_intentos where not ok and en > now() - interval '15 minutes') >= 20 then
    insert into public.inv_aparato_intentos (ok) values (false);
    return jsonb_build_object('ok', false, 'motivo', 'demasiados intentos: esperá 15 minutos y pedile un código nuevo al gerente');
  end if;
  select * into c from public.inv_dispositivo_codigos
   where huella = encode(sha256(convert_to(upper(btrim(coalesce(p_codigo, ''))), 'UTF8')), 'hex')
     and usado_en is null and vence_en > now()
   for update;
  if not found then
    insert into public.inv_aparato_intentos (ok) values (false);
    return jsonb_build_object('ok', false, 'motivo', 'código inválido o vencido: pedile uno nuevo al gerente');
  end if;
  insert into public.inv_aparato_intentos (ok) values (true);
  v_cred := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.inv_dispositivos (location_id, nombre, areas, huella, habilitado_por)
  values (c.location_id, c.nombre, c.areas, encode(sha256(convert_to(v_cred, 'UTF8')), 'hex'), c.creado_por)
  returning id into v_id;
  update public.inv_dispositivo_codigos set usado_en = now(), dispositivo_id = v_id where id = c.id;
  return jsonb_build_object('ok', true, 'credencial', v_cred, 'local', c.location_id, 'areas', c.areas, 'nombre', c.nombre,
                            'vence_en', now() + interval '180 days');
end $$;

create function public.inv_aparato_catalogo(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', p_area using errcode = '42501';
  end if;
  return public._inv_conteo_catalogo(d.location_id, p_area);
end $$;

-- «La vez pasada»: SOLO si el valor tecleado cae fuera de la banda; si no, nada (no revela el número).
create function public.inv_aparato_vez_pasada(p_credencial text, p_lugar uuid, p_producto uuid, p_valor numeric)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial); lg public.inv_lugares; b record;
begin
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.location_id <> d.location_id or not (lg.area = any (d.areas)) then
    raise exception 'el lugar no es de este aparato' using errcode = '42501';
  end if;
  select * into b from public._inv_banda(p_lugar, p_producto);
  if b.minimo is null or p_valor is null or (p_valor >= b.minimo and p_valor <= b.maximo) then
    return jsonb_build_object('fuera', false);
  end if;
  return jsonb_build_object('fuera', true, 'fecha', b.fecha, 'cantidad', b.cantidad);
end $$;

create function public.inv_aparato_enviar(p_credencial text, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  return public._inv_conteo_guardar(d.location_id, d.areas, d.id, null, p_envio);
end $$;

-- ── 7. Contar con sesión (mismas reglas; queda la sesión Y el nombre elegido) ──────────────────────────────────────
create function public.inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_puede_contar(p_local) then
    raise exception 'sin acceso al conteo de este local' using errcode = '42501';
  end if;
  return public._inv_conteo_catalogo(p_local, p_area);
end $$;

create function public.inv_conteo_enviar(p_local text, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_puede_contar(p_local) then
    raise exception 'sin acceso al conteo de este local' using errcode = '42501';
  end if;
  return public._inv_conteo_guardar(p_local, array['barra', 'cocina'], null, auth.uid(), p_envio);
end $$;

-- ── 8. Aprobar (I16): owner o manager del local que NO contó ese lugar ─────────────────────────────────────────────
create function public.inv_conteo_aprobar(p_envio uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios;
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if not ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) then
    raise exception 'aprueba owner o manager del local' using errcode = '42501';
  end if;
  if e.perfil_id = auth.uid()
     or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid()) then
    raise exception 'quien contó no aprueba su propio conteo (I16)' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se aprueba el último' using errcode = 'P0001'; end if;
  if e.tipo <> 'completo' then raise exception 'un conteo % no se aprueba (no ancla)', e.tipo using errcode = 'P0001'; end if;
  if e.aprobado_en is null then
    update public.inv_conteo_envios set aprobado_por = auth.uid(), aprobado_en = now() where id = p_envio;
  end if;
  return jsonb_build_object('id', p_envio, 'aprobado', true,
                            'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                                  'habilitado_por_nombre', pr.full_name, 'habilitado_en', d.habilitado_en)
                                          from public.inv_dispositivos d left join public.profiles pr on pr.id = d.habilitado_por
                                         where d.id = e.dispositivo_id),
                            'area_anclada', exists (select 1 from public._inv_anclas(e.location_id, e.area, e.fecha_conteo) a
                                                     where a.fecha = e.fecha_conteo));
end $$;

-- ── 8b. Revisión (gerencia): cada envío de un área y fecha, con quién contó, desde dónde y quién habilitó el aparato.
-- I16 desde el aparato (decisión del dueño): se acepta que en el aparato se elija un nombre; el encargado ve quién
-- habilitó ese aparato y cuándo, y la sesión que contó si fue con sesión.
create function public.inv_conteo_revision(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'lugar_id', e.lugar_id, 'lugar', lg.nombre, 'tipo', e.tipo, 'estado', e.estado,
             'enviado_en', e.enviado_en, 'recibido_en', e.recibido_en,
             'conto', (select x.nombre from public._inv_conteo_empleados(p_local) x where x.id = e.empleado_id),
             'empleado_id', e.empleado_id,
             'origen', case when e.dispositivo_id is not null then 'aparato' else 'sesion' end,
             'sesion', (select jsonb_build_object('id', pr.id, 'nombre', pr.full_name) from public.profiles pr where pr.id = e.perfil_id),
             'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                   'habilitado_por_nombre', ph.full_name, 'habilitado_en', d.habilitado_en)
                           from public.inv_dispositivos d left join public.profiles ph on ph.id = d.habilitado_por
                          where d.id = e.dispositivo_id),
             'aprobado_por', (select jsonb_build_object('id', pa.id, 'nombre', pa.full_name) from public.profiles pa where pa.id = e.aprobado_por),
             'aprobado_en', e.aprobado_en,
             'lineas', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id),
             'fuera_banda', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda))
           order by lg.orden, lg.nombre, e.recibido_en)
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha), '[]'::jsonb);
end $$;

-- ── 9. Stock (gerencia): último conteo completo aprobado + flujos posteriores, al CIERRE del día p_fecha ─────────────
-- Conteo a la apertura (D-G22-2): un flujo del día del ancla va DESPUÉS del conteo. Un flujo con día < ancla no cambia
-- el stock posterior (FE tardía). Cantidades en la unidad del producto; sin costo (la valorización es V1).
create function public.inv_stock(p_local text, p_area text, p_fecha date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_fecha date := coalesce(p_fecha, public._inv_hoy_cr()); v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al stock de este local' using errcode = '42501';
  end if;
  if p_area not in ('barra', 'cocina') then raise exception 'área desconocida' using errcode = '22023'; end if;
  with anclas as (select a.fecha from public._inv_anclas(p_local, p_area, v_fecha) a),
  lin as (     -- lo contado por producto en cada fecha anclada (suma de sus lugares)
    select l.producto_id, e.fecha_conteo, sum(l.cantidad) as cant
      from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo in (select fecha from anclas)
       and e.estado = 'vigente' and e.tipo = 'completo' and e.aprobado_en is not null
     group by 1, 2),
  prods as (   -- productos del área: en un lugar activo del área, o contados en alguna ancla
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from lin),
  base as (    -- por producto: la última fecha anclada en que se contó (sin ninguna: sin total)
    select distinct on (pr.producto_id) pr.producto_id, x.fecha_conteo as ancla, x.cant as conteo
      from prods pr left join lin x on x.producto_id = pr.producto_id
     order by pr.producto_id, x.fecha_conteo desc nulls last),
  flujos as (
    select b.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from base b
      join public.inv_movimientos m on m.producto_id = b.producto_id and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= b.ancla
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) <= v_fecha
     where b.ancla is not null
     group by b.producto_id)
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'fecha', v_fecha, 'al', 'cierre del día',
           'ultima_ancla', (select max(fecha) from anclas),
           'productos', coalesce(jsonb_agg(jsonb_build_object(
              'producto_id', b.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
              'ancla', b.ancla, 'conteo', b.conteo, 'flujos', coalesce(f.neto, 0),
              'stock', case when b.ancla is null or coalesce(f.sin_regla, 0) > 0 then null else b.conteo + coalesce(f.neto, 0) end,
              'negativo', b.ancla is not null and coalesce(f.sin_regla, 0) = 0 and b.conteo + coalesce(f.neto, 0) < 0,
              'sin_total', b.ancla is null,
              'sin_regla', coalesce(f.sin_regla, 0),
              'compras_a_confirmar', coalesce(f.a_confirmar, 0))
            order by p.nombre, b.producto_id), '[]'::jsonb))
    into v_res
    from base b join public.inv_productos p on p.id = b.producto_id
    left join flujos f on f.producto_id = b.producto_id;
  return v_res;
end $$;

-- ── 10. Permisos de ejecución ───────────────────────────────────────────────────────────────────────────────────────
do $acl244$
declare f text;
begin
  foreach f in array array[
      'public.inv_jefe_area_marcar(uuid,text,text,boolean)', 'public.inv_conteo_area_configurar(text,text,date,boolean)',
      'public.inv_lugar_guardar(text,text,uuid,text,integer)', 'public.inv_lugar_baja(uuid)',
      'public.inv_lugar_productos(uuid,uuid[])', 'public.inv_lugares(text,text)',
      'public.inv_aparato_codigo(text,text[],text)', 'public.inv_aparatos(text)', 'public.inv_aparato_revocar(uuid)',
      'public.inv_conteo_catalogo(text,text)', 'public.inv_conteo_enviar(text,jsonb)', 'public.inv_conteo_aprobar(uuid)',
      'public.inv_conteo_revision(text,text,date)', 'public.inv_stock(text,text,date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  -- el aparato sin sesión: SOLO estas cuatro, y sin credencial válida no devuelven nada
  foreach f in array array['public.inv_aparato_activar(text)', 'public.inv_aparato_catalogo(text,text)',
                           'public.inv_aparato_vez_pasada(text,uuid,uuid,numeric)', 'public.inv_aparato_enviar(text,jsonb)'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $acl244$;
