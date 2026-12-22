-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 307 · El jefe del área cierra el conteo, y el contador recibe el correo                 ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Decisión del dueño (22-dic): el cierre del jefe reemplaza la aprobación de
-- gerencia. `inv_conteo_aprobar` queda IGUAL y convive (una app vieja en caché sigue andando).
--
-- Qué hace al cerrar, por lugar (las reglas de la 247, 254, 301 y 302):
--   · completo → vale y ancla como hoy (_inv_anclas no cambia) · con faltantes → vale lo contado y NO ancla (301)
--   · contado por partes («Guardar y seguir») y ya sin faltantes → es completo: queda completo y ancla
--   · «no está acá» → sale del lugar, salvo que antes le hubieran puesto un número o después lo volvieran a poner o a contar
--     ahí: ese se queda, sin número, y el lugar queda a medias (la misma sugerencia que ve gerencia al aprobar)
--   · número muy distinto sin confirmar → el jefe lo confirma en la misma pantalla; si no, ese lugar NO vale (247)
--   · reconteo pedido → el conteo viejo sin aprobar no vale (254); uno ya aprobado sigue valiendo hasta que llegue el nuevo
--   · lo ya aprobado no se toca. Todo lo que falta queda en el resumen guardado, en la pantalla y en el correo.
-- Un envío que llega después del cierre (otra tablet sin señal, app vieja) entra como siempre y REABRE solo el cierre.
-- `cierre_desde` (por local y área): antes de esa fecha no hay cierre. Los conteos del 14 y del 21-dic no se tocan.
-- Se cierra el conteo actual o el ANTERIOR (el día 1 y los lunes cambian la fecha: lo que quedó sin cerrar no se pierde).
-- Un lugar sin productos (o dado de baja ese día) sin conteo no deja anclar (_inv_anclas): el cierre queda a medias y lo dice.
-- «Reabrir» y «Pedir reconteo»: owner, contador y manager del local, con motivo, mientras todavía se puede contar.
-- Correo: lo manda la Edge `conteo-cierre-email`; la base lleva el estado y lo toma un solo intento a la vez.
-- No toca _inv_conteo_guardar, _inv_anclas, inv_stock, inv_consumo_real, caja (I5) ni sagrados. Sin pg_net ni cron.
-- Vuelta atrás: scripts/sql/307_rollback.sql. Pruebas y mutaciones: scripts/sql/307_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda307$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.inv_conteo_pedir_reconteo(uuid,text)', '015d7e79ecedd1ef85cb86f611b61213'),
      ('public.inv_conteo_aprobar(uuid,uuid[])', '511289872cb04073de631f769ce2ab7e'),
      ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', '9c3edfc5b68eead259f1bbf24d1c2311'),
      ('public._inv_anclas(text,text,date)', 'ace1a4e02d1e095ef89b78565a4bd070'),
      ('public._inv_conteo_gerencia(text)', '09eb008594c660b64a8b49c8e2a6a945'),
      ('public._inv_aparato(text)', 'a261fc12b5ec1c4a0c60fab222be1b31')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '307: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
  if to_regclass('public.inv_conteo_cierres') is not null then
    raise exception '307: inv_conteo_cierres ya existe: se para sin tocar nada';
  end if;
end $guarda307$;

-- ── 1. Esquema ──
alter table public.inv_conteo_areas add column cierre_desde date not null default date '2026-12-28';
comment on column public.inv_conteo_areas.cierre_desde is
  '307: primera fecha de conteo que cierra el jefe del área. Antes no hay cierre ni aviso (los conteos viejos quedan como están).';

create table public.inv_conteo_cierres (
  id               uuid        primary key,                    -- lo pone el aparato: un doble toque o un reintento es el mismo cierre
  location_id      text        not null references public.locations (id),
  area             text        not null check (area in ('barra', 'cocina')),
  fecha_conteo     date        not null,
  n                integer     not null check (n >= 1),
  tipo             text        not null check (tipo in ('completo', 'a_medias')),
  tardio           boolean     not null,
  empleado_id      uuid        not null references public.employees (id),
  dispositivo_id   uuid        not null references public.inv_dispositivos (id),
  cerrado_en       timestamptz not null default now(),
  resumen          jsonb       not null,
  reabierto_en     timestamptz,
  reabierto_por    uuid,                                       -- null con motivo = lo reabrió un envío que llegó después
  reabierto_motivo text,
  correo_estado    text        not null default 'pendiente' check (correo_estado in ('pendiente', 'enviando', 'enviado', 'fallo')),
  correo_intentos  integer     not null default 0,
  correo_tomado_en timestamptz,
  correo_en        timestamptz,
  correo_error     text        check (correo_error is null or length(correo_error) <= 60),
  correo_contador  boolean,
  unique (location_id, area, fecha_conteo, n),
  constraint inv_conteo_cierres_reabierto_ck check ((reabierto_en is null) = (reabierto_motivo is null) and (reabierto_por is null or reabierto_en is not null))
);
comment on table public.inv_conteo_cierres is
  '307: cada cierre del conteo de un área por su jefe, con la foto de lo contado y lo que faltó. Vale el último (n); si tiene reabierto_en, el área está abierta. Sin políticas ni grants: solo por funciones.';
alter table public.inv_conteo_cierres enable row level security;
revoke all on table public.inv_conteo_cierres from public, anon, authenticated;

alter table public.inv_conteo_envios add column cierre_id uuid references public.inv_conteo_cierres (id);
comment on column public.inv_conteo_envios.cierre_id is '307: el cierre que hizo valer este envío (null = lo aprobó gerencia o no está aprobado).';

-- ── 2. Internas ──
-- Las fechas de conteo que se pueden cerrar hoy: la actual y la anterior, desde `cierre_desde`.
create function public._inv_cierre_fechas(p_local text, p_area text)
returns table (fecha date, actual boolean) language sql stable security definer set search_path = public, pg_temp as $$
  select f.fecha, f.actual
    from public.inv_conteo_areas a
    cross join lateral (select public._inv_conteo_fecha(public._inv_hoy_cr()) as hoy) h
    cross join lateral (values (h.hoy, true), (public._inv_conteo_fecha(h.hoy - 1), false)) f(fecha, actual)
   where a.location_id = p_local and a.area = p_area and a.activo and f.fecha >= a.arranque and f.fecha >= a.cierre_desde
$$;

-- ¿Todavía se puede contar esa fecha? La misma ventana de _inv_conteo_guardar: hasta el día siguiente, y solo la fecha actual.
create function public._inv_cierre_contable(p_fecha date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public._inv_conteo_fecha(public._inv_hoy_cr()) = p_fecha and public._inv_hoy_cr() <= p_fecha + 1
$$;

create function public._inv_cierre_ultimo(p_local text, p_area text, p_fecha date)
returns public.inv_conteo_cierres language sql stable security definer set search_path = public, pg_temp as $$
  select c from public.inv_conteo_cierres c where c.location_id = p_local and c.area = p_area and c.fecha_conteo = p_fecha order by c.n desc limit 1
$$;

-- ¿Quedó algo para cerrar en esa fecha? Se contó algo (o se cerró y se reabrió) y no está cerrado.
create function public._inv_cierre_abierto(p_local text, p_area text, p_fecha date)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from public._inv_cierre_ultimo(p_local, p_area, p_fecha) c where c.id is not null and c.reabierto_en is null)
     and exists (select 1 from public.inv_conteo_envios e where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha
                    and e.estado = 'vigente' and e.tipo <> 'prueba')
$$;

-- «La noche» del día del conteo: desde las 20:00 de Costa Rica.
create function public._inv_cierre_vencido(p_fecha date, p_ahora timestamptz)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select (p_ahora at time zone 'America/Costa_Rica') >= p_fecha + time '20:00'
$$;

-- Foto del área: por lugar, qué hay contado y qué falta, y qué le pasa si se cierra ahora. Sin costos ni proveedores.
create function public._inv_cierre_resumen(p_local text, p_area text, p_fecha date)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with c as (select (p_fecha + 2)::timestamp at time zone 'America/Costa_Rica' as corte),   -- fin de la ventana de esa fecha (como _inv_anclas)
  x as (                 -- cada producto activo de cada lugar activo, con lo que dice el envío que vale
    select lg.id as lugar_id, lg.nombre as lugar, lg.orden, p.id as producto_id, p.nombre, p.unidad, pl.orden as orden_p,
           e.id as envio_id, e.tipo, coalesce(e.aprobado_en is not null and e.tipo = 'completo' and e.reconteo_en is null, false) as bloqueado, (e.aprobado_en is not null or e.origen = 'importado') as vale, e.reconteo_en is not null as reconteo, e.reconteo_motivo,
           l.cantidad, l.fuera_banda, l.fuera_confirmado,
           ne.producto_id is not null as dicen_no, ne.antes,
           ne.producto_id is not null and coalesce(ne.antes, 0) <= 0
             -- 302: después lo volvieron a poner ahí (reordenar no cuenta) o lo contaron ahí en otra fecha
             and not exists (select 1 from public.inv_producto_lugar r
                              where r.lugar_id = lg.id and r.producto_id = p.id and r.baja_en > ne.contado_en
                                and not exists (select 1 from public.inv_producto_lugar s where s.lugar_id = r.lugar_id and s.producto_id = r.producto_id
                                                   and s.id <> r.id and s.en <= r.baja_en and (s.baja_en is null or s.baja_en > r.baja_en)))
             and not exists (select 1 from public.inv_conteo_envios d join public.inv_conteo_lineas dl on dl.envio_id = d.id
                              where d.lugar_id = lg.id and d.estado = 'vigente' and d.tipo <> 'prueba' and d.fecha_conteo > p_fecha
                                and dl.producto_id = p.id) as sale
      from c cross join public.inv_lugares lg
      join public.inv_producto_lugar pl on pl.lugar_id = lg.id and pl.activo
      join public.inv_productos p on p.id = pl.producto_id and p.activo
      left join public.inv_conteo_envios e on e.lugar_id = lg.id and e.fecha_conteo = p_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'
      left join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = p.id
      left join public.inv_conteo_no_esta ne on ne.envio_id = e.id and ne.producto_id = p.id and ne.estado = 'propuesto' and e.aprobado_en is null
     where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null and coalesce(lg.vigente_desde, lg.creado_en) < c.corte
       -- lo que pusieron en el lugar después de esa fecha no falta en ella (reordenar no cuenta: sale y entra en el mismo instante)
       and (pl.en < c.corte or pl.origen_id is not null or l.producto_id is not null or ne.producto_id is not null
            or exists (select 1 from public.inv_producto_lugar r where r.lugar_id = lg.id and r.producto_id = p.id and r.en < c.corte and r.baja_en >= c.corte))),
  g as (
    select lugar_id, lugar, orden, envio_id, tipo, bloqueado, vale, reconteo, reconteo_motivo,
           count(*) filter (where not sale) as total,
           count(cantidad) as contados,
           coalesce(jsonb_agg(nombre order by orden_p, nombre, producto_id) filter (where cantidad is null and not sale), '[]') as faltan,
           coalesce(jsonb_agg(jsonb_build_object('id', producto_id, 'nombre', nombre) order by orden_p, nombre, producto_id) filter (where sale), '[]') as salen,
           coalesce(jsonb_agg(jsonb_build_object('id', producto_id, 'nombre', nombre, 'antes', antes) order by orden_p, nombre, producto_id)
                    filter (where dicen_no and not sale), '[]') as quedan,
           coalesce(jsonb_agg(jsonb_build_object('producto_id', producto_id, 'nombre', nombre, 'unidad', unidad, 'cantidad', cantidad,
                                                 'confirmado', fuera_confirmado, 'fecha', v.fecha, 'vez_pasada', v.cant) order by orden_p, nombre, producto_id)
                    filter (where fuera_banda), '[]') as distintos,
           count(*) filter (where fuera_banda and not fuera_confirmado) as sin_confirmar
      from x left join lateral (   -- la vez pasada: como _inv_banda, pero de una fecha ANTERIOR (al volver a cerrar, el de hoy ya vale)
        select pe.fecha_conteo as fecha, l2.cantidad as cant
          from public.inv_conteo_envios pe join public.inv_conteo_lineas l2 on l2.envio_id = pe.id and l2.producto_id = x.producto_id
         where x.fuera_banda and pe.lugar_id = x.lugar_id and pe.estado = 'vigente' and pe.tipo = 'completo' and pe.fecha_conteo < p_fecha
           and (pe.aprobado_en is not null or pe.origen = 'importado')
         order by pe.fecha_conteo desc limit 1) v on true
     group by lugar_id, lugar, orden, envio_id, tipo, bloqueado, vale, reconteo, reconteo_motivo),
  h as (
    select g.*, case
             when envio_id is null then 'sin_contar'
             when vale and reconteo then 'vale_reconteo'
             when vale and tipo = 'completo' then 'vale'
             when vale then 'vale_a_medias'
             when reconteo then 'reconteo'
             when sin_confirmar > 0 then 'a_confirmar'
             when contados = 0 and total > 0 then 'sin_contar'
             when (tipo = 'completo' or jsonb_array_length(faltan) = 0) and jsonb_array_length(quedan) = 0 then 'listo'   -- por partes y sin faltantes: completo
             else 'a_medias' end as estado
      from g),
  t as (                 -- los que «no están» salen SOLO si el lugar vale; si no, siguen ahí y sin número
    select h.*, total + case when estado in ('listo', 'a_medias') then 0 else jsonb_array_length(salen) end as total_v from h),
  ap as (                -- lugares que _inv_anclas pide y que no tienen nada para contar
    select lg.id, lg.nombre, lg.orden, case when lg.baja_en is null then 'sin_productos' else 'de_baja' end as motivo
      from c cross join public.inv_lugares lg
     where lg.location_id = p_local and lg.area = p_area and coalesce(lg.vigente_desde, lg.creado_en) < c.corte
       and (lg.baja_en is null or lg.baja_en >= (p_fecha::timestamp at time zone 'America/Costa_Rica'))
       and not exists (select 1 from h where h.lugar_id = lg.id)
       and not exists (select 1 from public.inv_conteo_envios e where e.lugar_id = lg.id and e.fecha_conteo = p_fecha and e.estado = 'vigente'
                          and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')))
  select jsonb_build_object('fecha', p_fecha,
           'lugares_total', count(*), 'lugares_contados', count(*) filter (where contados > 0 or (estado in ('listo', 'vale') and total = 0)),
           'total', coalesce(sum(total_v), 0), 'contados', coalesce(sum(contados), 0),
           'aparte', (select coalesce(jsonb_agg(jsonb_build_object('nombre', ap.nombre, 'motivo', ap.motivo) order by ap.orden, ap.nombre, ap.id), '[]') from ap),
           'lugares', coalesce(jsonb_agg(jsonb_build_object('id', lugar_id, 'nombre', lugar, 'envio_id', envio_id, 'estado', estado, 'bloqueado', bloqueado,
                        'total', total_v, 'contados', contados, 'faltan', faltan, 'salen', salen, 'quedan', quedan, 'distintos', distintos,
                        'reconteo_motivo', reconteo_motivo) order by orden, lugar, lugar_id), '[]'))
    from t
$$;

-- Un cierre para mostrar. El correo que quedó a medio mandar hace más de 2 minutos se ve como «no salió».
create function public._inv_cierre_json(c public.inv_conteo_cierres)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select case when c.id is null then null else jsonb_build_object(
    'id', c.id, 'n', c.n, 'tipo', c.tipo, 'tardio', c.tardio, 'cerrado_en', c.cerrado_en,
    'quien', coalesce((select x.nombre from public._inv_conteo_empleados(c.location_id) x where x.id = c.empleado_id), c.resumen->>'quien'),
    'aparato', (select d.nombre from public.inv_dispositivos d where d.id = c.dispositivo_id),
    'contados', c.resumen->'contados', 'total', c.resumen->'total',
    'reabierto', case when c.reabierto_en is not null then jsonb_build_object('en', c.reabierto_en, 'motivo', c.reabierto_motivo,
                   'solo', c.reabierto_por is null, 'por', (select p.full_name from public.profiles p where p.id = c.reabierto_por)) end,
    'correo', jsonb_build_object('en', c.correo_en, 'error', c.correo_error, 'contador', c.correo_contador,
                'estado', case when c.correo_estado = 'enviando' and c.correo_tomado_en < now() - interval '2 minutes'
                then case when c.correo_en is null then 'fallo' else 'enviado' end else c.correo_estado end)) end
$$;

-- Aparato habilitado para el área + (si viene) empleado que es jefe vigente de esa área (la misma marca que mira la 270).
create function public._inv_cierre_aparato(p_credencial text, p_area text)
returns public.inv_dispositivos language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if p_area is null or (p_area = any (d.areas)) is not true then
    raise exception 'este aparato no está habilitado para el área %', coalesce(p_area, '?') using errcode = '42501';
  end if;
  return d;
end $$;

create function public._inv_cierre_jefes(p_local text, p_area text)
returns table (id uuid, nombre text) language sql stable security definer set search_path = public, pg_temp as $$
  select x.id, x.nombre from public._inv_conteo_empleados(p_local) x
   where exists (select 1 from public.inv_jefes_area j where j.vigente and j.location_id = p_local and j.area = p_area and j.employee_id = x.id)
$$;

-- ── 3. Aparato: ver qué falta y cerrar ──
-- p_fecha null = el conteo actual. «anterior»: el conteo de antes, si se contó algo y quedó sin cerrar.
create function public.inv_aparato_cierre_ver(p_credencial text, p_area text, p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area); v_fecha date; v_res jsonb; v_ant jsonb;
begin
  select f.fecha into v_fecha from public._inv_cierre_fechas(d.location_id, p_area) f where case when p_fecha is null then f.actual else f.fecha = p_fecha end;
  v_ant := case when p_fecha is null then (
    select jsonb_build_object('fecha', f.fecha) from public._inv_cierre_fechas(d.location_id, p_area) f
     where not f.actual and public._inv_cierre_abierto(d.location_id, p_area, f.fecha)) end;
  if v_fecha is null then return jsonb_build_object('disponible', false, 'anterior', v_ant); end if;
  v_res := public._inv_cierre_resumen(d.location_id, p_area, v_fecha);
  return jsonb_build_object('disponible', true, 'fecha', v_fecha, 'resumen', v_res, 'huella', md5(v_res::text),
    'se_puede_contar', public._inv_cierre_contable(v_fecha), 'anterior', v_ant,
    'cierre', public._inv_cierre_json(public._inv_cierre_ultimo(d.location_id, p_area, v_fecha)),
    'jefes', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'nombre', j.nombre) order by j.nombre, j.id)
                         from public._inv_cierre_jefes(d.location_id, p_area) j), '[]'::jsonb));
end $$;

-- p_huella: lo que el jefe tenía en pantalla. Si algo cambió (otra tablet mandó, gerencia pidió reconteo), no se cierra a ciegas.
-- p_confirmar: [{lugar_id, producto_id}] de los números muy distintos que el jefe dijo que están bien.
create function public.inv_aparato_cierre_cerrar(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_huella text,
                                                 p_a_medias boolean default false, p_confirmar jsonb default '[]', p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area);
  v_fecha date; v_res jsonb; v_prev public.inv_conteo_cierres; c public.inv_conteo_cierres;
  v_por uuid; v_quien text; v_completo boolean; lg jsonb; v_n int; v_envios uuid[] := '{}';
begin
  if p_id is null then raise exception 'falta el id del cierre' using errcode = '22023'; end if;
  -- un cierre a la vez por área: el segundo toque espera y encuentra el primero
  perform 1 from public.inv_conteo_areas a where a.location_id = d.location_id and a.area = p_area for update;
  select f.fecha into v_fecha from public._inv_cierre_fechas(d.location_id, p_area) f where case when p_fecha is null then f.actual else f.fecha = p_fecha end;
  select * into c from public.inv_conteo_cierres where id = p_id;
  if found then
    if c.location_id <> d.location_id or c.area <> p_area then raise exception 'ese id de cierre ya se usó' using errcode = '23505'; end if;
    return jsonb_build_object('repetido', true, 'cierre', public._inv_cierre_json(c));
  end if;
  if v_fecha is null then raise exception 'no hay un conteo para cerrar' using errcode = 'P0001'; end if;
  select j.nombre into v_quien from public._inv_cierre_jefes(d.location_id, p_area) j where j.id = p_empleado;
  if not found then
    raise exception 'solo el jefe de % cierra el conteo', case p_area when 'barra' then 'Barra' else 'Cocina' end using errcode = '42501';
  end if;
  v_prev := public._inv_cierre_ultimo(d.location_id, p_area, v_fecha);
  if v_prev.id is not null and v_prev.reabierto_en is null then
    return jsonb_build_object('repetido', true, 'cierre', public._inv_cierre_json(v_prev));
  end if;

  -- candados en el orden de _inv_conteo_guardar: lugar y después envío
  perform 1 from public.inv_lugares l where l.location_id = d.location_id and l.area = p_area and l.baja_en is null order by l.id for update;
  perform 1 from public.inv_conteo_envios e where e.location_id = d.location_id and e.area = p_area and e.fecha_conteo = v_fecha
     and e.estado = 'vigente' and e.tipo <> 'prueba' order by e.id for update;
  v_res := public._inv_cierre_resumen(d.location_id, p_area, v_fecha);
  if md5(v_res::text) is distinct from p_huella then
    raise exception 'el conteo cambió mientras lo mirabas: revisá de nuevo y cerrá' using errcode = 'P0001', detail = 'cambio';
  end if;

  v_por := public._inv_lugares_por(p_empleado);
  if jsonb_typeof(coalesce(p_confirmar, '[]')) <> 'array' then raise exception 'confirmaciones ilegibles' using errcode = '22023'; end if;
  update public.inv_conteo_lineas l set fuera_confirmado = true, fuera_confirmado_por = v_por, fuera_confirmado_en = now()
    from public.inv_conteo_envios e, jsonb_array_elements(coalesce(p_confirmar, '[]')) k
   where e.id = l.envio_id and e.location_id = d.location_id and e.area = p_area and e.fecha_conteo = v_fecha and e.estado = 'vigente'
     and e.tipo <> 'prueba' and e.lugar_id::text = lower(k->>'lugar_id') and l.producto_id::text = lower(k->>'producto_id')
     and l.fuera_banda and not l.fuera_confirmado;
  v_res := public._inv_cierre_resumen(d.location_id, p_area, v_fecha);

  if not exists (select 1 from jsonb_array_elements(v_res->'lugares') x
                  where x->>'estado' in ('vale', 'vale_a_medias', 'vale_reconteo', 'listo', 'a_medias')) then
    raise exception 'todavía no hay ningún lugar contado que se pueda cerrar' using errcode = 'P0001';
  end if;
  -- completo = todo contado Y nada que impida anclar: nunca «completo» con un stock que no arranca
  select bool_and(x->>'estado' in ('vale', 'listo') and jsonb_array_length(x->'faltan') = 0) and jsonb_array_length(v_res->'aparte') = 0 into v_completo from jsonb_array_elements(v_res->'lugares') x;
  if not v_completo and p_a_medias is not true then
    raise exception 'falta algo por contar: cerralo a medias o terminá de contar' using errcode = 'P0001', detail = 'a_medias';
  end if;

  -- hacer valer cada lugar que se puede (los mismos efectos que inv_conteo_aprobar)
  for lg in select x from jsonb_array_elements(v_res->'lugares') x where x->>'estado' in ('listo', 'a_medias') loop
    update public.inv_producto_lugar pl set activo = false, baja_por = v_por, baja_en = now()
     where pl.lugar_id = (lg->>'id')::uuid and pl.activo and pl.producto_id in (select (s->>'id')::uuid from jsonb_array_elements(lg->'salen') s);
    update public.inv_conteo_no_esta set resuelto_por = v_por, resuelto_en = now(),
           estado = case when producto_id in (select (s->>'id')::uuid from jsonb_array_elements(lg->'quedan') s) then 'se_queda' else 'sacado' end
     where envio_id = (lg->>'envio_id')::uuid and estado = 'propuesto';
    update public.inv_conteo_envios set aprobado_por = v_por, aprobado_en = now(),
           tipo = case when lg->>'estado' = 'listo' then 'completo' else 'parcial' end
     where id = (lg->>'envio_id')::uuid and estado = 'vigente' and aprobado_en is null;
    get diagnostics v_n = row_count;
    if v_n <> 1 then raise exception 'el conteo cambió mientras lo mirabas: revisá de nuevo y cerrá' using errcode = 'P0001', detail = 'cambio'; end if;
    v_envios := v_envios || (lg->>'envio_id')::uuid;
  end loop;

  insert into public.inv_conteo_cierres (id, location_id, area, fecha_conteo, n, tipo, tardio, empleado_id, dispositivo_id, resumen)
  values (p_id, d.location_id, p_area, v_fecha, coalesce(v_prev.n, 0) + 1, case when v_completo then 'completo' else 'a_medias' end,
          public._inv_hoy_cr() > v_fecha, p_empleado, d.id,
          v_res || jsonb_build_object('quien', v_quien,
            'local', (select l.name from public.locations l where l.id = d.location_id),
            'motivo_reabierto', v_prev.reabierto_motivo,
            'area_anclada', exists (select 1 from public._inv_anclas(d.location_id, p_area, v_fecha) a where a.fecha = v_fecha)))
  returning * into c;
  update public.inv_conteo_envios set cierre_id = p_id where id = any (v_envios);
  return jsonb_build_object('repetido', false, 'cierre', public._inv_cierre_json(c));
end $$;

-- ── 4. Un envío que llega con el área cerrada la reabre (nada queda dado por cerrado sin estarlo) ──
create function public._inv_cierre_envio_nuevo()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.inv_conteo_cierres c set reabierto_en = now(), reabierto_motivo = 'Llegó un conteo después del cierre'
   where c.location_id = new.location_id and c.area = new.area and c.fecha_conteo = new.fecha_conteo and c.reabierto_en is null
     and c.n = (select max(u.n) from public.inv_conteo_cierres u where u.location_id = new.location_id and u.area = new.area and u.fecha_conteo = new.fecha_conteo);
  return null;
end $$;
create trigger inv_conteo_envios_cierre after insert on public.inv_conteo_envios
  for each row when (new.tipo <> 'prueba' and new.origen = 'app') execute function public._inv_cierre_envio_nuevo();

-- ── 5. Gerencia: ver, reabrir y pedir reconteo (el contador, solo esto: no cuenta, no confirma, no aprueba) ──
create function public.inv_conteo_cierre_estado(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public._inv_conteo_gerencia(p_local) is not true then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'aplica', exists (select 1 from public.inv_conteo_areas a where a.location_id = p_local and a.area = p_area and a.activo
                         and p_fecha >= a.cierre_desde and p_fecha >= a.arranque),
    'se_puede_contar', public._inv_cierre_contable(p_fecha),
    'cierres', coalesce((select jsonb_agg(public._inv_cierre_json(c) || jsonb_build_object('resumen', c.resumen) order by c.n desc)
                           from public.inv_conteo_cierres c where c.location_id = p_local and c.area = p_area and c.fecha_conteo = p_fecha), '[]'::jsonb),
    'envios', coalesce((select jsonb_object_agg(e.id, c.resumen->>'quien') from public.inv_conteo_envios e join public.inv_conteo_cierres c on c.id = e.cierre_id
                         where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha), '{}'::jsonb));
end $$;

create function public.inv_conteo_cierre_reabrir(p_cierre uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.inv_conteo_cierres; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  select * into c from public.inv_conteo_cierres where id = p_cierre for update;
  if not found then raise exception 'cierre desconocido' using errcode = '22023'; end if;
  if public._inv_conteo_gerencia(c.location_id) is not true then
    raise exception 'reabre el owner, el contador o el manager del local' using errcode = '42501';
  end if;
  if c.id is distinct from (public._inv_cierre_ultimo(c.location_id, c.area, c.fecha_conteo)).id then
    raise exception 'ese cierre fue reemplazado: actualizá y mirá el último' using errcode = 'P0001';
  end if;
  if c.reabierto_en is not null then
    return jsonb_build_object('repetido', true, 'cierre', public._inv_cierre_json(c));
  end if;
  if not public._inv_cierre_contable(c.fecha_conteo) then
    raise exception 'la fecha de conteo % ya cerró: nadie podría contar lo que falta', c.fecha_conteo using errcode = 'P0001';
  end if;
  if length(v_motivo) < 3 or length(v_motivo) > 200 then
    raise exception 'escribí el motivo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  update public.inv_conteo_cierres set reabierto_en = now(), reabierto_por = auth.uid(), reabierto_motivo = v_motivo where id = p_cierre returning * into c;
  return jsonb_build_object('repetido', false, 'cierre', public._inv_cierre_json(c));
end $$;

-- Pedir reconteo (cuerpo de la 296 + «307»)
create or replace function public.inv_conteo_pedir_reconteo(p_envio uuid, p_motivo text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_motivo text := btrim(coalesce(p_motivo, ''));
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if public._inv_conteo_gerencia(e.location_id) is not true then   -- 307: también el contador · 296: sin rol (cuenta inactiva) no pasa
    raise exception 'pide reconteo el owner, el contador o el manager del local' using errcode = '42501';
  end if;
  if e.origen <> 'app' or e.tipo = 'prueba' then
    raise exception 'ese conteo no se recuenta (es de la planilla o de prueba)' using errcode = 'P0001';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se pide reconteo del último' using errcode = 'P0001'; end if;
  if public._inv_hoy_cr() > e.fecha_conteo + 1 then
    raise exception 'la fecha de conteo % ya cerró: el reconteo no podría entrar', e.fecha_conteo using errcode = 'P0001';
  end if;
  if length(v_motivo) < 3 or length(v_motivo) > 200 then
    raise exception 'escribí el motivo del reconteo (de 3 a 200 letras)' using errcode = '22023';
  end if;
  if e.reconteo_en is not null then    -- repetido: queda el primero
    return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', true, 'motivo', e.reconteo_motivo,
                              'aprobado', e.aprobado_en is not null);
  end if;
  update public.inv_conteo_envios set reconteo_motivo = v_motivo, reconteo_por = auth.uid(), reconteo_en = now()
   where id = p_envio;
  -- 307: con el área cerrada, pedir reconteo la reabre (el jefe la vuelve a cerrar cuando llegue el nuevo)
  update public.inv_conteo_cierres c set reabierto_en = now(), reabierto_por = auth.uid(), reabierto_motivo = v_motivo
   where c.id = (public._inv_cierre_ultimo(e.location_id, e.area, e.fecha_conteo)).id and c.reabierto_en is null;
  return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', false, 'motivo', v_motivo, 'aprobado', e.aprobado_en is not null);
end $$;

-- Inicio: áreas sin cerrar desde la noche del día del conteo, y cierres cuyo correo no le llegó al contador. El conteo anterior
-- sigue avisando si se contó algo y no se cerró, o si falta su correo (si nadie contó nada, ya no hay qué cerrar).
create function public.inv_conteo_cierres_pendientes()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('local', y.location_id, 'local_nombre', l.name, 'area', y.area, 'fecha', y.fecha, 'que', y.que,
                                               'reabierto', y.reabierto) order by l.name, y.area, y.fecha), '[]'::jsonb)
    from (select a.location_id, a.area, f.fecha, c.reabierto_en is not null as reabierto,
                 case when c.id is null or c.reabierto_en is not null
                      then case when public._inv_cierre_vencido(f.fecha, now()) and (f.actual or public._inv_cierre_abierto(a.location_id, a.area, f.fecha)) then 'sin_cerrar' end
                      when c.correo_estado = 'enviado' and c.correo_contador is not false then null
                      when c.correo_estado in ('fallo', 'enviado') or c.cerrado_en < now() - interval '10 minutes' then 'correo' end as que
            from public.inv_conteo_areas a
            cross join lateral public._inv_cierre_fechas(a.location_id, a.area) f
            left join lateral (select u.* from public.inv_conteo_cierres u where u.location_id = a.location_id and u.area = a.area
                                and u.fecha_conteo = f.fecha order by u.n desc limit 1) c on true
           where public._inv_conteo_gerencia(a.location_id)
             and exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                          where pl.activo and lg.location_id = a.location_id and lg.area = a.area and lg.baja_en is null)) y
    join public.locations l on l.id = y.location_id
   where y.que is not null
$$;

-- ── 6. Correo (Edge conteo-cierre-email) ──
-- ¿Quien llama puede mandar el correo de este cierre? El aparato del mismo local y área, o la gerencia con sesión.
create function public.inv_cierre_correo_permiso(p_cierre uuid, p_credencial text default null)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.inv_conteo_cierres; d public.inv_dispositivos;
begin
  if p_credencial is null and auth.uid() is null then return false; end if;
  if p_credencial is not null then d := public._inv_aparato(p_credencial); end if;   -- credencial mala: 42501
  select * into c from public.inv_conteo_cierres where id = p_cierre;
  if not found then return false; end if;
  if p_credencial is not null then return d.location_id = c.location_id and c.area = any (d.areas); end if;
  return coalesce(public._inv_conteo_gerencia(c.location_id), false);
end $$;

-- Toma el correo para UN intento (service_role). Ya enviado, en curso o de un cierre reemplazado: no se manda. p_contador: hoy está
-- configurada la copia del contador. Si el correo ya salió SIN ella, se toma una vez más, solo para el contador (`solo_contador`).
create function public.inv_cierre_correo_tomar(p_cierre uuid, p_contador boolean)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare c public.inv_conteo_cierres;
begin
  select * into c from public.inv_conteo_cierres where id = p_cierre for update;
  if not found then return jsonb_build_object('tomar', false, 'motivo', 'desconocido'); end if;
  if c.correo_estado = 'enviado' and (c.correo_contador is not false or p_contador is not true) then return jsonb_build_object('tomar', false, 'motivo', 'enviado', 'contador', c.correo_contador); end if;
  if c.correo_estado = 'enviando' and c.correo_tomado_en > now() - interval '2 minutes' then
    return jsonb_build_object('tomar', false, 'motivo', 'en_curso');
  end if;
  if c.id is distinct from (public._inv_cierre_ultimo(c.location_id, c.area, c.fecha_conteo)).id then
    return jsonb_build_object('tomar', false, 'motivo', 'reemplazado');
  end if;
  update public.inv_conteo_cierres set correo_estado = 'enviando', correo_intentos = correo_intentos + 1, correo_tomado_en = now(), correo_error = null
   where id = p_cierre returning * into c;
  return jsonb_build_object('tomar', true, 'intento', c.correo_intentos, 'solo_contador', c.correo_en is not null, 'cierre', jsonb_build_object(
           'id', c.id, 'area', c.area, 'fecha', c.fecha_conteo, 'n', c.n, 'tipo', c.tipo, 'tardio', c.tardio, 'cerrado_en', c.cerrado_en, 'resumen', c.resumen));
end $$;

create function public.inv_cierre_correo_resultado(p_cierre uuid, p_intento integer, p_ok boolean, p_error text default null, p_contador boolean default null)
returns void language sql volatile security definer set search_path = public, pg_temp as $$
  update public.inv_conteo_cierres
     set correo_estado = case when p_ok or correo_en is not null then 'enviado' else 'fallo' end,   -- lo que ya salió no se vuelve «fallo»
         correo_en = case when p_ok then coalesce(correo_en, now()) else correo_en end,
         correo_error = case when p_ok then null else left(coalesce(p_error, 'desconocido'), 60) end,
         correo_contador = case when p_ok then coalesce(correo_contador, false) or coalesce(p_contador, false) else correo_contador end
   where id = p_cierre and (p_ok or (correo_estado = 'enviando' and correo_intentos = p_intento))   -- un fallo tardío o de un intento viejo no pisa
$$;

-- ── 7. Permisos de ejecución ──
do $acl307$
declare f text;
begin
  foreach f in array array['_inv_cierre_fechas(text,text)', '_inv_cierre_contable(date)', '_inv_cierre_abierto(text,text,date)', '_inv_cierre_ultimo(text,text,date)', '_inv_cierre_vencido(date,timestamptz)',
      '_inv_cierre_resumen(text,text,date)', '_inv_cierre_json(public.inv_conteo_cierres)', '_inv_cierre_aparato(text,text)',
      '_inv_cierre_jefes(text,text)', '_inv_cierre_envio_nuevo()', 'inv_aparato_cierre_ver(text,text,date)',
      'inv_aparato_cierre_cerrar(text,text,uuid,uuid,text,boolean,jsonb,date)', 'inv_conteo_cierre_estado(text,text,date)',
      'inv_conteo_cierre_reabrir(uuid,text)', 'inv_conteo_cierres_pendientes()', 'inv_cierre_correo_permiso(uuid,text)',
      'inv_cierre_correo_tomar(uuid,boolean)', 'inv_cierre_correo_resultado(uuid,integer,boolean,text,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $acl307$;
-- del aparato, sin sesión: la credencial es la llave (como la 244 y la 270)
grant execute on function public.inv_aparato_cierre_ver(text, text, date) to anon, authenticated;
grant execute on function public.inv_aparato_cierre_cerrar(text, text, uuid, uuid, text, boolean, jsonb, date) to anon, authenticated;
grant execute on function public.inv_cierre_correo_permiso(uuid, text) to anon, authenticated;
grant execute on function public.inv_conteo_cierre_estado(text, text, date) to authenticated;
grant execute on function public.inv_conteo_cierre_reabrir(uuid, text) to authenticated;
grant execute on function public.inv_conteo_cierres_pendientes() to authenticated;
grant execute on function public.inv_cierre_correo_tomar(uuid, boolean) to service_role;
grant execute on function public.inv_cierre_correo_resultado(uuid, integer, boolean, text, boolean) to service_role;

commit;
