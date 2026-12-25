-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 316 · Anotar merma (PR 1): lo que se tira de un producto contado, desde Satori Conteo     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Spec: docs/specs/SPEC-merma.md (decidida el 24-dic: D-M1 a D-M4).
--
-- Una merma es un hecho: qué se tiró, cuánto, por qué, quién lo anotó y a qué hora. NO cambia ningún conteo, ni el stock, ni «se gastó»
-- (el conteo ya no vio lo que se tiró): escribe SOLO inv_mermas. No escribe conteos, inv_movimientos, caja (I5) ni sagrados, y no
-- reemplaza ninguna función viva. Sin pg_net ni cron. Ninguna columna de plata ni de proveedor.
--   · Un id, una merma: el id lo pone la tablet. Repetida igual, «repetida»; el mismo id con otro contenido, rechazo.
--   · No se edita ni se borra (candado): se anula, una sola vez. La anula quien la anotó, el mismo día, o el jefe vigente del área,
--     hasta el final del día siguiente (gerencia anula en el PR 2).
--   · La hora que vale (`momento`) es la del servidor menos lo que esperó en la tablet: la regla del conteo (302).
--   · No toma candados de lugares, envíos ni áreas: no se cruza con contar ni con cerrar (307).
-- `receta_id`, `perfil_id` y los motivos de un plato nacen con la tabla para que los PR 2 y 3 no la cambien; el PR 1 no los acepta.
-- Vuelta atrás: scripts/sql/316_rollback.sql. Pruebas y mutaciones: scripts/sql/316_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda316$
declare v text;
begin
  select string_agg(f, ', ') into v from unnest(array['_inv_cierre_aparato(text,text)', '_inv_cierre_jefes(text,text)', '_inv_conteo_empleados(text)',
      '_inv_conteo_gerencia(text)', '_inv_productos_del_area(text,text)', '_inv_hoy_cr()']) f
   where to_regprocedure('public.' || f) is null;
  if v is not null or to_regclass('public.inv_conteo_areas') is null or to_regclass('public.inv_recetas') is null then
    raise exception '316: falta lo de antes (244, 246, 298 o 307): %. Se para sin tocar nada', coalesce(v, 'tablas');
  end if;
  if to_regclass('public.inv_mermas') is not null then
    raise exception '316: inv_mermas ya existe: se para sin tocar nada';
  end if;
end $guarda316$;

-- ── 1. Tabla ──
create table public.inv_mermas (
  id                  uuid        primary key,                 -- lo pone la tablet: un reintento o un doble toque es la misma fila
  location_id         text        not null references public.locations (id),
  area                text        not null check (area in ('barra', 'cocina')),
  producto_id         uuid        references public.inv_productos (id),
  receta_id           uuid        references public.inv_recetas (id),   -- PR 3
  cantidad            numeric     not null check (cantidad > 0 and cantidad < 1000000),
  unidad              text        not null,                    -- la de conteo ese día: si después cambia, no se convierte sola
  tecleado            numeric     check (tecleado > 0 and tecleado < 1000000),   -- lo que se tecleó, solo si la base convirtió
  tecleado_unidad     text        check (tecleado_unidad in ('kg')),
  motivo              text        not null check (motivo in ('se_vencio', 'se_cayo', 'sobro', 'salio_mal', 'volvio', 'otro')),
  nota                text        check (nota = btrim(nota) and length(nota) between 1 and 80),
  anotada_en          timestamptz not null,                    -- reloj de la tablet
  recibida_en         timestamptz not null default now(),      -- reloj del servidor
  momento             timestamptz not null,                    -- la hora que vale
  empleado_id         uuid        references public.employees (id),
  dispositivo_id      uuid        references public.inv_dispositivos (id),
  perfil_id           uuid        references public.profiles (id),      -- PR 2: anotada con sesión
  anulada_en          timestamptz,
  anulada_motivo      text        check (anulada_motivo in ('producto', 'cantidad', 'no_era', 'repetida', 'deshecha')),
  anulada_empleado    uuid        references public.employees (id),
  anulada_dispositivo uuid        references public.inv_dispositivos (id),
  anulada_perfil      uuid        references public.profiles (id),
  constraint inv_mermas_que_ck check (num_nonnulls(producto_id, receta_id) = 1),
  constraint inv_mermas_tecleado_ck check ((tecleado is null) = (tecleado_unidad is null)),
  constraint inv_mermas_nota_ck check (motivo <> 'otro' or nota is not null),
  constraint inv_mermas_quien_ck check (num_nonnulls(dispositivo_id, perfil_id) = 1 and (dispositivo_id is null or empleado_id is not null)),
  constraint inv_mermas_anulada_ck check ((anulada_en is null) = (anulada_motivo is null)
    and num_nonnulls(anulada_dispositivo, anulada_perfil) = (anulada_en is not null)::int and (anulada_dispositivo is null) = (anulada_empleado is null))
);
create index inv_mermas_area_idx on public.inv_mermas (location_id, area, momento);
create index inv_mermas_aparato_idx on public.inv_mermas (dispositivo_id, recibida_en);
comment on table public.inv_mermas is
  '316: lo que se tiró, anotado cuando pasa. Sin plata ni proveedor. Nunca cambia un conteo, el stock ni «se gastó»: explica una parte. No se edita ni se borra, se anula. Sin políticas ni grants: solo por funciones.';
alter table public.inv_mermas enable row level security;
revoke all on table public.inv_mermas from public, anon, authenticated;

-- El candado: solo se puede escribir la anulación, y una vez.
create function public._inv_mermas_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'una merma no se borra: se anula' using errcode = '42501';
  end if;
  if old.anulada_en is not null or new.anulada_en is null
     or (to_jsonb(new) - array['anulada_en', 'anulada_motivo', 'anulada_empleado', 'anulada_dispositivo', 'anulada_perfil'])
        is distinct from (to_jsonb(old) - array['anulada_en', 'anulada_motivo', 'anulada_empleado', 'anulada_dispositivo', 'anulada_perfil']) then
    raise exception 'una merma no se cambia: se anula una vez y se anota de nuevo' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger inv_mermas_candado before update or delete on public.inv_mermas for each row execute function public._inv_mermas_candado();
create trigger inv_mermas_candado_vaciar before truncate on public.inv_mermas for each statement execute function public._inv_mermas_candado();

-- ── 2. Aparato ──
-- Lo anotado hoy y ayer en el área, y «lo de siempre» (los 8 productos con más anotaciones en 30 días que el área sigue contando).
-- Lista blanca: ni quién anotó, ni costo, ni proveedor, ni stock.
create function public.inv_aparato_merma_hoy(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area); v_hoy date := public._inv_hoy_cr();
begin
  if not exists (select 1 from public.inv_conteo_areas a where a.location_id = d.location_id and a.area = p_area and a.activo) then
    return jsonb_build_object('disponible', false, 'hoy', v_hoy, 'ahora', now(), 'siempre', '[]'::jsonb, 'mermas', '[]'::jsonb);
  end if;
  return jsonb_build_object('disponible', true, 'hoy', v_hoy, 'ahora', now(),
    'siempre', coalesce((select jsonb_agg(s.producto_id order by s.n desc, s.ultima desc, s.producto_id) from (
        select m.producto_id, count(*) as n, max(m.momento) as ultima
          from public.inv_mermas m join public._inv_productos_del_area(d.location_id, p_area) p on p.id = m.producto_id
         where m.location_id = d.location_id and m.area = p_area and m.anulada_en is null and m.momento > now() - interval '30 days'
         group by m.producto_id order by n desc, ultima desc, m.producto_id limit 8) s), '[]'::jsonb),
    'mermas', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'producto_id', m.producto_id, 'nombre', p.nombre, 'cantidad', trim_scale(m.cantidad),
        'unidad', m.unidad, 'tecleado', trim_scale(m.tecleado), 'tecleado_unidad', m.tecleado_unidad, 'motivo', m.motivo, 'nota', m.nota,
        'momento', m.momento, 'dia', (m.momento at time zone 'America/Costa_Rica')::date, 'anulada', m.anulada_en is not null) order by m.momento desc, m.id)
      from public.inv_mermas m join public.inv_productos p on p.id = m.producto_id
     where m.location_id = d.location_id and m.area = p_area and m.momento >= (v_hoy - 1)::timestamp at time zone 'America/Costa_Rica'), '[]'::jsonb));
end $$;

-- p_merma: {id, empleado_id, producto_id, cantidad, unidad, en_kilos, motivo, nota, anotada_en, reloj_aparato}
--   unidad = la de conteo que la tablet tenía; en_kilos = la cantidad se tecleó en kilos. Convierte la BASE, con el contenido cargado.
create function public.inv_aparato_merma_anotar(p_credencial text, p_area text, p_merma jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area);
  n public.inv_mermas; q public.inv_mermas; p public.inv_productos;
  v_reloj timestamptz; v_cant numeric; v_kilos boolean;
begin
  begin
    n.id := (p_merma->>'id')::uuid; n.empleado_id := (p_merma->>'empleado_id')::uuid; n.producto_id := (p_merma->>'producto_id')::uuid;
    v_cant := (p_merma->>'cantidad')::numeric; v_kilos := coalesce((p_merma->>'en_kilos')::boolean, false);
    n.anotada_en := (p_merma->>'anotada_en')::timestamptz; v_reloj := (p_merma->>'reloj_aparato')::timestamptz;
    -- la hora del dato: la del servidor menos lo que esperó en la tablet, medido con el MISMO reloj (302). Sin reloj, nunca después de ahora
    n.momento := case when v_reloj is null then least(n.anotada_en, now()) else now() - greatest(v_reloj - n.anotada_en, interval '0') end;
  exception when others then
    raise exception 'envío ilegible (id, producto, cantidad o fecha)' using errcode = '22023';
  end;
  n.unidad := p_merma->>'unidad'; n.motivo := p_merma->>'motivo'; n.nota := nullif(btrim(p_merma->>'nota'), '');
  if n.id is null or n.empleado_id is null or n.producto_id is null or n.unidad is null or n.motivo is null
     or n.anotada_en is null or n.momento is null or not isfinite(n.momento) or not isfinite(n.anotada_en) or n.momento < now() - interval '366 days' then
    raise exception 'envío ilegible (id, producto, cantidad o fecha)' using errcode = '22023';
  end if;
  if (v_cant > 0 and v_cant < 1000000) is not true then raise exception 'poné cuánto se tiró' using errcode = '22023'; end if;
  if n.motivo not in ('se_vencio', 'se_cayo', 'otro') then raise exception 'ese motivo no va con un producto' using errcode = '22023'; end if;
  if n.motivo = 'otro' and n.nota is null then raise exception 'contá en pocas palabras qué pasó' using errcode = '22023'; end if;
  if n.motivo <> 'otro' then n.nota := null; end if;
  if length(n.nota) > 80 then raise exception 'la nota es de hasta 80 letras' using errcode = '22023'; end if;

  -- reintento, doble toque o el mismo id desde otro aparato: antes de mirar el catálogo, que pudo cambiar mientras esperaba
  select * into q from public.inv_mermas m where m.id = n.id;
  if not found then
    if not exists (select 1 from public.inv_conteo_areas a where a.location_id = d.location_id and a.area = p_area and a.activo) then
      raise exception 'el área % no está habilitada para contar en este local', p_area using errcode = 'P0001';
    end if;
    if not exists (select 1 from public._inv_conteo_empleados(d.location_id) e where e.id = n.empleado_id) then
      raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
    end if;
    select x.* into p from public.inv_productos x join public._inv_productos_del_area(d.location_id, p_area) a on a.id = x.id where x.id = n.producto_id;
    if not found then
      raise exception 'ese producto ya no se cuenta en %: avisale al jefe', case p_area when 'barra' then 'Barra' else 'Cocina' end using errcode = '22023';
    end if;
    if n.unidad not in ('g', 'ud', 'botella', 'paquete', 'litro', 'galon', 'cubeta', 'orden') then
      raise exception 'unidad desconocida' using errcode = '22023';
    end if;
    n.cantidad := v_cant;
    if v_kilos then
      if n.unidad <> 'g' and (p.unidad_base = 'g' and p.contenido_base > 1 and p.unidad = n.unidad) is not true then
        raise exception 'ese producto no tiene cargado cuánto pesa: anotalo por unidad' using errcode = '22023';   -- nunca se inventa un factor (RC-6)
      end if;
      n.tecleado := v_cant; n.tecleado_unidad := 'kg';
      n.cantidad := round(v_cant * 1000 / case when n.unidad = 'g' then 1 else p.contenido_base end, 6);
    end if;
    if (n.cantidad > 0 and n.cantidad < 1000000) is not true then raise exception 'poné cuánto se tiró' using errcode = '22023'; end if;
    -- un tope por aparato y día. La fila del aparato ya quedó tomada (_inv_aparato): se cuenta de a una
    if (select count(*) from public.inv_mermas m where m.dispositivo_id = d.id
           and m.recibida_en >= public._inv_hoy_cr()::timestamp at time zone 'America/Costa_Rica') >= 200 then
      raise exception 'esta tablet ya anotó 200 mermas hoy: avisale al encargado' using errcode = '54000';
    end if;
    insert into public.inv_mermas (id, location_id, area, producto_id, cantidad, unidad, tecleado, tecleado_unidad, motivo, nota, anotada_en, momento, empleado_id, dispositivo_id)
    values (n.id, d.location_id, p_area, n.producto_id, n.cantidad, n.unidad, n.tecleado, n.tecleado_unidad, n.motivo, n.nota, n.anotada_en, n.momento, n.empleado_id, d.id)
    on conflict (id) do nothing returning * into q;
    if found then return jsonb_build_object('ok', true, 'repetida', false, 'id', q.id, 'cantidad', trim_scale(q.cantidad), 'momento', q.momento); end if;
    select * into q from public.inv_mermas m where m.id = n.id;       -- entró a la vez desde otro lado
  end if;
  if (q.location_id, q.area, q.producto_id, q.empleado_id, q.unidad, coalesce(q.tecleado, q.cantidad), q.tecleado is not null, q.motivo, q.nota, q.anotada_en)
     is distinct from (d.location_id, p_area, n.producto_id, n.empleado_id, n.unidad, v_cant, v_kilos, n.motivo, n.nota, n.anotada_en) then
    raise exception 'ese id ya se usó para otra merma' using errcode = '23505';
  end if;
  return jsonb_build_object('ok', true, 'repetida', true, 'id', q.id, 'cantidad', trim_scale(q.cantidad), 'momento', q.momento);
end $$;

-- Anular: quien la anotó, el mismo día; el jefe vigente del área, hasta el final del día siguiente. La fila queda, con quién y cuándo.
create function public.inv_aparato_merma_anular(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area);
  q public.inv_mermas; v_dias int; v_jefe boolean; v_area text := case p_area when 'barra' then 'Barra' else 'Cocina' end;
begin
  if (p_motivo in ('producto', 'cantidad', 'no_era', 'repetida', 'deshecha')) is not true then
    raise exception 'elegí por qué la anulás' using errcode = '22023';
  end if;
  select * into q from public.inv_mermas m where m.id = p_id and m.location_id = d.location_id and m.area = p_area for update;
  if not found then raise exception 'esa merma no es de este local y área' using errcode = '22023'; end if;
  if not exists (select 1 from public._inv_conteo_empleados(d.location_id) e where e.id = p_empleado) then
    raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
  end if;
  if q.anulada_en is not null then return jsonb_build_object('ok', true, 'repetida', true); end if;
  v_dias := public._inv_hoy_cr() - (q.momento at time zone 'America/Costa_Rica')::date;
  v_jefe := exists (select 1 from public._inv_cierre_jefes(d.location_id, p_area) j where j.id = p_empleado);
  if v_dias > 1 or v_dias = 1 and not exists (select 1 from public._inv_cierre_jefes(d.location_id, p_area)) then   -- o es de ayer y el área no tiene jefe
    raise exception 'ya no se anula desde acá. Avisale al encargado' using errcode = 'P0001';
  elsif not v_jefe and q.empleado_id is distinct from p_empleado then
    raise exception 'solo la anula quien la anotó o el jefe de %', v_area using errcode = '42501';
  elsif not v_jefe and v_dias > 0 then
    raise exception 'es de ayer: solo la anula el jefe de %', v_area using errcode = '42501';
  end if;
  update public.inv_mermas set anulada_en = now(), anulada_motivo = p_motivo, anulada_empleado = p_empleado, anulada_dispositivo = d.id where id = q.id;
  return jsonb_build_object('ok', true, 'repetida', false);
end $$;

-- ── 3. Gerencia: leer (dueño, contador, manager de ese local). En cantidades; los colones y las señales van en el PR 2 ──
create function public.inv_mermas(p_local text, p_area text, p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public._inv_conteo_gerencia(p_local) is not true then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  if (p_area in ('barra', 'cocina') and p_desde <= p_hasta and p_hasta - p_desde <= 92) is not true then
    raise exception 'elegí un área y hasta tres meses' using errcode = '22023';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'producto_id', m.producto_id, 'nombre', p.nombre, 'cantidad', trim_scale(m.cantidad), 'unidad', m.unidad,
      'unidad_hoy', p.unidad, 'tecleado', trim_scale(m.tecleado), 'tecleado_unidad', m.tecleado_unidad, 'motivo', m.motivo, 'nota', m.nota, 'momento', m.momento, 'recibida_en', m.recibida_en,
      'quien', (select e.full_name from public.employees e where e.id = m.empleado_id), 'aparato', (select a.nombre from public.inv_dispositivos a where a.id = m.dispositivo_id),
      'anulada_en', m.anulada_en, 'anulada_motivo', m.anulada_motivo, 'anulo', (select e.full_name from public.employees e where e.id = m.anulada_empleado)) order by m.momento desc, m.id)
    from public.inv_mermas m join public.inv_productos p on p.id = m.producto_id
   where m.location_id = p_local and m.area = p_area
     and m.momento >= p_desde::timestamp at time zone 'America/Costa_Rica' and m.momento < (p_hasta + 1)::timestamp at time zone 'America/Costa_Rica'), '[]'::jsonb);
end $$;

-- ── 4. Permisos de ejecución ──
do $acl316$
declare f text;
begin
  foreach f in array array['_inv_mermas_candado()', 'inv_aparato_merma_hoy(text,text)', 'inv_aparato_merma_anotar(text,text,jsonb)',
      'inv_aparato_merma_anular(text,text,uuid,uuid,text)', 'inv_mermas(text,text,date,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $acl316$;
-- del aparato, sin sesión: la credencial es la llave (como la 244, la 307 y la 314)
grant execute on function public.inv_aparato_merma_hoy(text, text) to anon, authenticated;
grant execute on function public.inv_aparato_merma_anotar(text, text, jsonb) to anon, authenticated;
grant execute on function public.inv_aparato_merma_anular(text, text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.inv_mermas(text, text, date, date) to authenticated;

commit;
