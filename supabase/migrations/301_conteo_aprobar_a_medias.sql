-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 301 · Un conteo a medias se puede aprobar y vale lo que sí se contó                     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Decisión del dueño (21-dic): «Sí, que valga lo contado».
--
-- Qué cambia:
--   · `inv_conteo_aprobar` acepta un parcial, SOLO del owner. Siguen igual: I16 para quien no es owner, reconteo pedido, «a
--     confirmar» sin confirmar, reemplazado y prueba (nunca), y el control de rol «is not true» (296). Un parcial sin ningún
--     número no se aprueba. Devuelve además tipo, contados y sin_contar.
--   · La regla de `inv_conteo_envios` (244) pedía «completo» para tener `aprobado_por`: ahora completo o parcial.
--   · `inv_consumo_real`: en un parcial aprobado, producto con línea = ok; asignado sin línea = `sin_contar` (con la marca
--     `a_medias: true`, para que la pantalla diga por qué). Sin aprobar sigue `a_medias`. Un producto con varios lugares
--     sigue necesitando número en TODOS (D-RC-5 a). Las fechas por defecto siguen saliendo de los completos; un parcial
--     aprobado solo las define si el área no tiene ninguna fecha con completos.
--   · Seguir contando un lugar aprobado a medias (`_inv_conteo_guardar`, `_inv_conteo_catalogo`, `_inv_lugar_envio_abierto`):
--     sin esto, aprobar un parcial cerraba el lugar. El envío nuevo lo reemplaza, conserva lo contado y entra SIN aprobar.
--     En el catálogo de la tablet «aprobado» quiere decir «lugar cerrado»: a medias viaja false y con sus líneas, así que la
--     app vieja también deja seguir.
-- Qué NO cambia: `_inv_anclas`, `inv_stock` y `_inv_banda` piden tipo = 'completo': un parcial aprobado no ancla el área, no
--   mueve el stock ni la banda de «muy distinto». Permisos de ejecución, igual; anon, nada nuevo.
-- No toca datos, caja (cash_movements, I5), inv_movimientos ni sagrados. Sin pg_net.
-- Guarda: md5 de los 5 cuerpos vigentes (leídos en prod el 21-dic, solo lectura, ledger 299) y el texto de la regla.
-- R16: la 300 está reservada por otro PR. Si esta entra antes, la que queda se renumera; ninguna depende de la otra.
-- Vuelta atrás: scripts/sql/301_rollback.sql. Pruebas y mutaciones: scripts/sql/301_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda301$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.inv_conteo_aprobar(uuid)', '45b0d3c7a2d59c77c177074c5bb84a39'),
      ('public.inv_consumo_real(text,text,date,date)', '610f226aed183451743a66f1e3fb1e69'),
      ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', '025964906884086ee0e3b2d8f27379b2'),
      ('public._inv_conteo_catalogo(text,text)', 'be7791630f4e8005443447f0ed800234'),
      ('public._inv_lugar_envio_abierto(uuid)', '74c77a4667ab6edc0b7205d7ca18127a')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '301: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
  if (select pg_get_constraintdef(c.oid) from pg_constraint c where c.conrelid = 'public.inv_conteo_envios'::regclass
         and c.conname = 'inv_conteo_envios_check1') is distinct from
     'CHECK (((aprobado_por IS NULL) OR (tipo = ''completo''::text)))' then
    raise exception '301: la regla inv_conteo_envios_check1 no es la esperada: se para sin tocar nada';
  end if;
end $guarda301$;

-- ── 1. La regla de la tabla: se aprueba un completo o un parcial; una prueba, nunca (antes solo «completo», 244) ──
alter table public.inv_conteo_envios drop constraint inv_conteo_envios_check1;
alter table public.inv_conteo_envios add constraint inv_conteo_envios_aprobado_tipo_ck
  check (aprobado_por is null or tipo in ('completo', 'parcial'));

-- ── 2. Aprobar (cuerpo de la 296 + «301») ──
create or replace function public.inv_conteo_aprobar(p_envio uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int; v_contados int; v_sin int;
begin
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'aprueba owner o manager del local' using errcode = '42501';
  end if;
  -- 295: el owner sí puede (decisión del dueño, 21-dic); queda quién contó y quién aprobó
  if (select public.get_my_role())::text is distinct from 'owner'
     and (e.perfil_id = auth.uid()
          or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid())) then
    raise exception 'quien contó no aprueba su propio conteo (I16)' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se aprueba el último' using errcode = 'P0001'; end if;
  -- 301: un conteo a medias lo aprueba SOLO el owner (decisión del dueño, 21-dic): vale lo contado y NO ancla el área. Los
  -- de prueba, nunca.
  if e.tipo not in ('completo', 'parcial') then raise exception 'un conteo % no se aprueba (no ancla)', e.tipo using errcode = 'P0001'; end if;
  if e.tipo = 'parcial' and (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'un conteo a medias lo aprueba solo el owner: pedí que lo terminen' using errcode = '42501';
  end if;
  -- 254: con reconteo pedido se aprueba el conteo NUEVO, no el que se mandó a recontar
  if e.aprobado_en is null and e.reconteo_en is not null then
    raise exception 'se pidió reconteo de ese lugar: se aprueba el conteo nuevo' using errcode = 'P0001';
  end if;
  -- 247: un número muy distinto a la vez pasada sin confirmar no ancla
  select count(*) into v_n from public.inv_conteo_lineas l where l.envio_id = p_envio and l.fuera_banda and not l.fuera_confirmado;
  if e.aprobado_en is null and v_n > 0 then
    raise exception 'hay % número(s) muy distintos a la vez pasada sin confirmar: confirmalos o que se vuelva a contar', v_n
      using errcode = 'P0001';
  end if;
  -- 301: cuántos productos del lugar tienen número en este envío y cuántos quedan sin contar
  select count(*) into v_contados from public.inv_conteo_lineas l where l.envio_id = p_envio;
  select count(*) into v_sin from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = e.lugar_id and pl.activo and p.activo
     and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = p_envio and l.producto_id = pl.producto_id);
  if e.tipo = 'parcial' and v_contados = 0 then
    raise exception 'ese conteo no tiene ningún número: no hay qué aprobar' using errcode = 'P0001';
  end if;
  if e.aprobado_en is null then
    update public.inv_conteo_envios set aprobado_por = auth.uid(), aprobado_en = now() where id = p_envio;
  end if;
  return jsonb_build_object('id', p_envio, 'aprobado', true, 'tipo', e.tipo, 'contados', v_contados, 'sin_contar', v_sin,   -- 301
                            'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                                  'habilitado_por_nombre', pr.full_name, 'habilitado_en', d.habilitado_en)
                                          from public.inv_dispositivos d left join public.profiles pr on pr.id = d.habilitado_por
                                         where d.id = e.dispositivo_id),
                            'area_anclada', exists (select 1 from public._inv_anclas(e.location_id, e.area, e.fecha_conteo) a
                                                     where a.fecha = e.fecha_conteo));
end $$;

-- ── 3. Consumo real (cuerpo de la 291 + «301») ──
create or replace function public.inv_consumo_real(p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_hoy date := public._inv_hoy_cr();
  v_a date;
  v_b date;
  v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al consumo de este local' using errcode = '42501';
  end if;
  if p_local is null then                     -- RC-8: ningún local por defecto (el owner sin local no ve «todos»)
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;

  -- B: la pedida o la última fecha del área con algún envío COMPLETO que sirve (vigente y aprobado o importado). 301: un
  -- aprobado a medias no corre la fecha por defecto; solo si el área no tiene ninguna fecha con completos se usa la suya.
  -- A mano (p_desde, p_hasta) se elige cualquiera.
  v_b := coalesce(p_hasta, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  -- A: la pedida o la anterior a B con algún envío que sirve
  v_a := coalesce(p_desde, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  if v_a is not null and v_b is not null and v_a >= v_b then
    raise exception 'el período va de un conteo a otro POSTERIOR' using errcode = '22023';
  end if;

  with
  fx as (                    -- las dos fechas del período (A puede faltar: primer conteo)
    select 'a'::text as k, v_a as f where v_a is not null
    union all select 'b', v_b where v_b is not null),
  lug as (                   -- lugares vigentes del local en cada fecha (regla de _inv_anclas), de cualquier área
    select lg.id, lg.area, lg.nombre, fx.k, fx.f
      from public.inv_lugares lg cross join fx
     where lg.location_id = p_local
       and coalesce(lg.vigente_desde, lg.creado_en) < ((fx.f + 2)::timestamp at time zone 'America/Costa_Rica')
       and (lg.baja_en is null or lg.baja_en >= (fx.f::timestamp at time zone 'America/Costa_Rica'))),
  env as (                   -- el envío que vale de cada lugar en cada fecha: el vigente que no es de prueba
    select distinct on (e.lugar_id, fx.k) e.id, e.lugar_id, fx.k, e.tipo,
           (e.aprobado_en is not null or e.origen = 'importado') as aprobado
      from public.inv_conteo_envios e join fx on e.fecha_conteo = fx.f
     where e.location_id = p_local and e.estado = 'vigente' and e.tipo <> 'prueba'
     order by e.lugar_id, fx.k, e.recibido_en desc),
  lin as (
    select env.k, env.lugar_id, l.producto_id, l.cantidad
      from env join public.inv_conteo_lineas l on l.envio_id = env.id),
  asig as (                  -- lugares de cada producto en cada fecha: asignado ese día, o con línea en el envío de ese día
    select pl.producto_id, lug.id as lugar_id, lug.k
      from public.inv_producto_lugar pl join lug on lug.id = pl.lugar_id
     where pl.location_id = p_local
       and (pl.en < ((lug.f + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
       and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (lug.f::timestamp at time zone 'America/Costa_Rica'))
    union
    select lin.producto_id, lin.lugar_id, lin.k from lin join lug on lug.id = lin.lugar_id and lug.k = lin.k),
  est as (                   -- estado de cada lugar de cada producto en cada fecha
    select a.producto_id, a.k, lug.nombre, lug.area, li.cantidad,
           case when e.id is null then 'sin_contar'
                when e.tipo <> 'completo' and not e.aprobado then 'a_medias'
                when not e.aprobado then 'sin_aprobar'
                when li.producto_id is null and e.tipo <> 'completo' then 'sin_contar'   -- 301: aprobado a medias, y este no se contó
                when li.producto_id is null then 'sin_linea'
                else 'ok' end as estado,
           coalesce(e.tipo <> 'completo' and e.aprobado, false) as lugar_a_medias   -- 301
      from asig a
      join lug on lug.id = a.lugar_id and lug.k = a.k
      left join env e on e.lugar_id = a.lugar_id and e.k = a.k
      left join lin li on li.lugar_id = a.lugar_id and li.k = a.k and li.producto_id = a.producto_id),
  tot as (                   -- total contado por producto y fecha: solo con TODOS sus lugares «ok» (D-RC-5 a)
    select producto_id, k,
           case when bool_and(estado = 'ok') then sum(cantidad) end as total,
           count(*) as lugares,
           array_agg(distinct area) as areas,
           coalesce(jsonb_agg(jsonb_build_object('lugar', nombre, 'estado', estado)
                                       || case when lugar_a_medias then '{"a_medias": true}'::jsonb else '{}'::jsonb end order by nombre)
                      filter (where estado <> 'ok'), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from est where area = p_area),
  flu as (                   -- [A, B): compras y NC vigentes suman; «a confirmar» aparte; otro tipo vigente = sin regla
    select m.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from public.inv_movimientos m join prods pr on pr.producto_id = m.producto_id
     where v_a is not null and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           ta.total as habia, tb.total as quedo,
           case when v_a is not null then round(coalesce(f.neto, 0), 4) end as entro,
           coalesce(f.sin_regla, 0) as sin_regla, coalesce(f.a_confirmar, 0) as a_confirmar,
           ta.faltan as faltan_a, tb.faltan as faltan_b, ta.lugares as lugares_a, tb.lugares as lugares_b,
           (select array_agg(distinct x order by x) from unnest(coalesce(ta.areas, '{}') || coalesce(tb.areas, '{}')) x
             where x <> p_area) as otras_areas,
           case when ta.total is not null and tb.total is not null and coalesce(f.sin_regla, 0) = 0
                then round(ta.total + coalesce(f.neto, 0) - tb.total, 4) end as se_gasto,
           c.costo, c.fuente
      from prods pr
      join public.inv_productos p on p.id = pr.producto_id and p.location_id = p_local
      left join tot ta on ta.producto_id = p.id and ta.k = 'a'
      left join tot tb on tb.producto_id = p.id and tb.k = 'b'
      left join flu f on f.producto_id = p.id
      left join lateral (    -- costo de referencia a la fecha B (regla de inv_costos con B en vez de hoy)
        select coalesce(pm.prom, ul.ult, p.costo_manual) as costo,
               case when pm.prom is not null then 'promedio_90' when ul.ult is not null then 'ultimo'
                    when p.costo_manual is not null then 'manual' end as fuente
          from (select round(sum(m.cantidad * m.costo_crc) / nullif(sum(m.cantidad), 0), 6) as prom
                  from public.inv_movimientos m
                 where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente'
                   and m.fecha > v_b - 90 and m.fecha <= v_b) pm
          left join lateral (select m.costo_crc as ult from public.inv_movimientos m
                              where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= v_b
                              order by m.fecha desc, m.creado_en desc, m.id desc limit 1) ul on true) c on v_b is not null),
  fil2 as (
    select fil.*,
           case when se_gasto is not null and costo is not null then round(se_gasto * costo, 2) end as colones,
           case when v_a is null then 'primer_conteo'
                when habia is null then 'falta_a'
                when quedo is null then 'falta_b'
                when sin_regla > 0 then 'sin_regla'
                when se_gasto < 0 then 'negativo'
                else 'ok' end as motivo
      from fil),
  sin_lugar as (             -- comprado en el período y sin ningún lugar de conteo activo (de eso no hay consumo real)
    select count(distinct p.id) as productos, round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) as comprado
      from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
     where v_a is not null and m.location_id = p_local and p.location_id = p_local
       and m.tipo = 'compra' and m.estado = 'vigente' and coalesce(p.inventariable, true)
       and public._inv_area_admite(p_area, p.area)   -- del área (regla de la 247: barra ← barra · cocina ← cocina, sushi · general → las dos)
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'desde', v_a, 'hasta', v_b,
           'dias', case when v_a is not null and v_b is not null then v_b - v_a end,
           'regla', 'ancla por producto (D-RC-5): con número en todos sus lugares, aprobados, en las dos fechas',
           'debio_gastarse', null,
           'cobertura', jsonb_build_object(
              'productos', (select count(*) from fil2),
              'con_total_desde', (select count(*) from fil2 where habia is not null),
              'con_total_hasta', (select count(*) from fil2 where quedo is not null),
              'con_consumo', (select count(*) from fil2 where se_gasto is not null),
              'negativos', (select count(*) from fil2 where se_gasto < 0),
              'sin_costo', (select count(*) from fil2 where se_gasto >= 0 and costo is null),
              'parcial', (select count(*) from fil2 where se_gasto is null) > 0),
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from fil2 where se_gasto >= 0 and colones is not null),
           'comprado_sin_lugar', (select jsonb_build_object('productos', s.productos, 'comprado_crc', s.comprado) from sin_lugar s),
           'fechas', coalesce((   -- fechas de conteo del área (para elegir otro período): lugares que sirven de cuántos
              select jsonb_agg(jsonb_build_object('fecha', x.fecha_conteo, 'lugares', x.n, 'sirven', x.ok) order by x.fecha_conteo desc)
                from (select e.fecha_conteo, count(distinct e.lugar_id) as n,
                             count(distinct e.lugar_id) filter (where (   -- 301: el aprobado a medias también sirve
                                    e.aprobado_en is not null or e.origen = 'importado')) as ok
                        from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
                       where e.location_id = p_local and lg.area = p_area and e.estado = 'vigente' and e.tipo <> 'prueba'
                         and e.fecha_conteo <= v_hoy
                       group by e.fecha_conteo order by e.fecha_conteo desc limit 26) x), '[]'::jsonb),
           'productos', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'producto_id', f.id, 'nombre', f.nombre, 'unidad', f.unidad,
                       'habia', f.habia, 'entro', f.entro, 'quedo', f.quedo, 'se_gasto', f.se_gasto,
                       'debio', null, 'colones', f.colones, 'costo', f.costo, 'costo_fuente', f.fuente,
                       'negativo', coalesce(f.se_gasto < 0, false), 'motivo', f.motivo,
                       'faltan_desde', coalesce(f.faltan_a, '[]'::jsonb), 'faltan_hasta', coalesce(f.faltan_b, '[]'::jsonb),
                       'lugares_desde', coalesce(f.lugares_a, 0), 'lugares_hasta', coalesce(f.lugares_b, 0),
                       'compras_a_confirmar', f.a_confirmar, 'sin_regla', f.sin_regla,
                       'otras_areas', to_jsonb(coalesce(f.otras_areas, '{}'::text[])))
                     order by abs(f.colones) desc nulls last, f.motivo = 'ok' desc, lower(f.nombre), f.id)
                from fil2 f), '[]'::jsonb))
    into v_res;
  return v_res;
end $$;

-- ── 4. Guardar (cuerpo de la 271 + «301») ──
create or replace function public._inv_conteo_guardar(p_local text, p_areas text[], p_dispositivo uuid, p_perfil uuid, p_envio jsonb)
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
  v_revela boolean;
  v_vig public.inv_conteo_envios;   -- 254
  v_pedido text;                    -- 267: el tipo que pidió la pantalla
  v_prev_tipo text;                 -- 267
  v_fusion int := 0;                -- 267: líneas que se conservaron del vigente
  v_prev_rec timestamptz;           -- 267: recibido_en (reloj del servidor) del vigente que se reemplaza
  v_viejas int := 0;                -- 267: líneas que llegaron más viejas que la vigente y no pisaron
  v_reloj timestamptz;              -- 267: reloj del aparato en el momento de mandar (lo pone la pantalla en cada intento)
  v_hora timestamptz;               -- 267: hora del dato en el reloj del SERVIDOR (nunca la del aparato)
  v_descartadas jsonb := '[]';      -- 267: las líneas que no pisaron (producto y nombre), para avisar en la pantalla
begin
  begin
    v_id := (p_envio->>'id')::uuid;
    v_emp := (p_envio->>'empleado_id')::uuid;
    v_enviado := coalesce((p_envio->>'enviado_en')::timestamptz, now());
    v_reloj := (p_envio->>'reloj_aparato')::timestamptz;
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
  select * into v_previo from public.inv_conteo_envios where id = v_id for update;
  if found then
    if v_previo.location_id <> p_local or v_previo.lugar_id is distinct from (p_envio->>'lugar_id')::uuid then
      raise exception 'ese id de envío ya se usó para otro lugar' using errcode = '23505';
    end if;
    -- 247: el mismo origen (mismo aparato o misma sesión) confirma «Sí, son N» de las líneas fuera de banda, si N es el
    -- mismo que quedó guardado. Otro origen solo ve «repetido».
    if v_previo.dispositivo_id is not distinct from p_dispositivo and v_previo.perfil_id is not distinct from p_perfil then
      v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_previo.area);
      begin
        update public.inv_conteo_lineas l set fuera_confirmado = true
          from jsonb_array_elements(p_envio->'lineas') x
         where l.envio_id = v_id and l.fuera_banda and not l.fuera_confirmado
           and l.producto_id::text = lower(x->>'producto_id')
           and coalesce((x->>'fuera_confirmado')::boolean, false)
           and l.cantidad = (x->>'cantidad')::numeric;
      exception when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
      end;
      return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                                'fecha_conteo', v_previo.fecha_conteo, 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela),
                                'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo, 'a_confirmar', '[]'::jsonb,
                              'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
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
  -- 247: el aparato ya está limitado a sus áreas; con sesión, la vez pasada solo de un área que ve (_inv_ve_vez_pasada)
  v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_lugar.area);
  if not exists (select 1 from public._inv_conteo_empleados(p_local) x where x.id = v_emp) then
    raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
  end if;

  -- 267: la hora del dato NO sale del reloj del aparato (una tablet adelantada o atrasada descartaba correcciones de
  -- otro). Es la hora del servidor al recibir menos lo que el dato esperó en el aparato (cola sin señal), medido con el
  -- MISMO reloj del aparato: reloj_aparato (al mandar) − enviado_en (al guardar). El desfase del aparato se cancela.
  -- Sin reloj_aparato (pantalla vieja en caché): enviado_en, nunca más adelante que el servidor.
  -- 271: un reloj absurdo (año 290000, infinito o más de un año de espera) es un envío ilegible, no un error de rango
  begin
    v_hora := case when p_envio->>'enviado_en' is null then now()
                   when v_reloj is null then least(v_enviado, now())
                   else now() - greatest(v_reloj - v_enviado, interval '0') end;
  exception when datetime_field_overflow or interval_field_overflow then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_hora is null or not isfinite(v_hora) or v_hora < now() - interval '366 days' then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end if;
  if v_enviado > now() + interval '5 minutes' then v_enviado := now(); end if;
  v_fecha := public._inv_conteo_fecha((v_hora at time zone 'America/Costa_Rica')::date);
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
  v_pedido := v_tipo;
  if v_tipo = 'completo' and v_faltan > 0 then v_tipo := 'parcial'; end if;

  -- 301: un aprobado A MEDIAS no cierra el lugar: se puede seguir contando. El envío nuevo lo reemplaza, conserva lo
  -- contado (fusión de la 267) y entra SIN aprobar (aprobado_* no se copia).
  -- 254: lo aprobado no se pisa. Solo un «Pedir reconteo» del encargado (owner o manager del local) lo deja reemplazar.
  if v_tipo <> 'prueba' then
    select * into v_vig from public.inv_conteo_envios
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
     for update;
    if found and v_vig.aprobado_en is not null and v_vig.tipo <> 'parcial' and v_vig.reconteo_en is null then
      raise exception 'ese lugar ya tiene un conteo aprobado del %: no se vuelve a contar salvo que el encargado pida reconteo', v_fecha
        using errcode = 'P0001';
    end if;
    -- 256: el reconteo de un APROBADO tiene que ser completo. Un parcial no ancla: si reemplazara al aprobado, el lugar
    -- quedaría sin ancla hasta que llegue un completo. El aprobado sigue valiendo hasta que llegue el completo.
    if found and v_vig.aprobado_en is not null and v_vig.tipo <> 'parcial' and v_vig.reconteo_en is not null and v_tipo = 'parcial' then
      raise exception 'el reconteo de un lugar ya aprobado se manda completo (todos los productos, con «Enviar»): hasta entonces sigue valiendo el aprobado'
        using errcode = 'P0001';
    end if;
  end if;

  if v_tipo <> 'prueba' then
    update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = v_id
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
    returning id, tipo, recibido_en into v_prev, v_prev_tipo, v_prev_rec;
  end if;

  -- 267: un parcial NO borra lo ya contado. Si reemplaza a un vigente del mismo lugar y día, lo tecleado ahora pisa solo
  -- esos productos y los demás se conservan (copiados del vigente, si siguen activos en el lugar). Lo aprobado completo nunca
  -- llega acá (254/256 lo rechazan arriba). Si con lo conservado no falta ninguno y se pidió «Enviar» o lo de antes ya
  -- era completo, queda completo; si no, sigue parcial.
  if v_tipo = 'parcial' and v_prev is not null then
    select count(*) into v_faltan
      from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
     where pl.lugar_id = v_lugar.id and pl.activo and p.activo
       and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id)
       and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = pl.producto_id);
    if v_faltan = 0 and (v_pedido = 'completo' or v_prev_tipo = 'completo') then v_tipo := 'completo'; end if;
  end if;

  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id,
                                        perfil_id, tipo, enviado_en)
  values (v_id, p_local, v_lugar.area, v_lugar.id, v_fecha, v_emp, p_dispositivo, p_perfil, v_tipo, v_enviado);

  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    v_prod := (v_lin->>'producto_id')::uuid;
    v_cant := (v_lin->>'cantidad')::numeric;
    -- 267: si la línea vigente de este producto es MÁS NUEVA que este dato (llegó tarde), no se pisa: se copia abajo y se
    -- devuelve en «descartadas» (la pantalla avisa: nada se descarta en silencio)
    if v_prev is not null and exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod
                                         and coalesce(l.contado_en, v_prev_rec) > v_hora) then
      v_viejas := v_viejas + 1;
      v_descartadas := v_descartadas || jsonb_build_object('producto_id', v_prod,
                         'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
      continue;
    end if;
    select * into b from public._inv_banda(v_lugar.id, v_prod);
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado, contado_en)
    values (v_id, v_prod, v_cant, (v_lin->>'cerradas')::numeric, (v_lin->>'fraccion')::numeric,
            coalesce((v_lin->>'gramos_confirmado')::boolean, false),
            coalesce(b.minimo is not null and (v_cant < b.minimo or v_cant > b.maximo), false),
            coalesce((v_lin->>'fuera_confirmado')::boolean, false), v_hora);
  end loop;

  -- 271: las que no pisaron quedan anotadas en el envío, para devolverlas también en un reintento con el mismo id
  if v_viejas > 0 then
    update public.inv_conteo_envios set descartadas = v_descartadas where id = v_id;
  end if;

  -- 267: lo que el vigente ya tenía y no vino ahora, se conserva tal cual (con su banda y su confirmación)
  if v_prev is not null and v_tipo <> 'prueba' then
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado, contado_en)
    select v_id, l.producto_id, l.cantidad, l.cerradas, l.fraccion, l.gramos_confirmado, l.fuera_banda, l.fuera_confirmado,
           coalesce(l.contado_en, v_prev_rec)
      from public.inv_conteo_lineas l
      join public.inv_producto_lugar pl on pl.lugar_id = v_lugar.id and pl.producto_id = l.producto_id and pl.activo
      join public.inv_productos p on p.id = l.producto_id and p.activo
     where l.envio_id = v_prev
       and not exists (select 1 from public.inv_conteo_lineas n where n.envio_id = v_id and n.producto_id = l.producto_id);
    get diagnostics v_fusion = row_count;
  end if;

  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', v_tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                            'faltan', v_faltan, 'reemplazo_a', v_prev, 'fusionadas', v_fusion, 'viejas', v_viejas, 'descartadas', v_descartadas, 'reconteo', coalesce(v_vig.reconteo_en is not null, false), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
end $$;

-- ── 5. Catálogo para contar (cuerpo de la 287 + «301») ──
create or replace function public._inv_conteo_catalogo(p_local text, p_area text)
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
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null and e.tipo <> 'parcial', -- 301: «aprobado» = lugar cerrado; a medias se sigue contando
                                                  
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo, -- 254
                                                   -- 267: lo ya contado hoy (sin aprobar), para que la pantalla lo muestre al reabrir
                                                   'lineas', case when e.aprobado_en is null or e.tipo = 'parcial' then coalesce((
                                                     select jsonb_agg(jsonb_build_object('producto_id', l.producto_id,
                                                              'cantidad', l.cantidad, 'cerradas', l.cerradas, 'fraccion', l.fraccion,
                                                              'gramos_confirmado', l.gramos_confirmado,
                                                              'fuera_confirmado', l.fuera_confirmado) order by l.producto_id)
                                                       from public.inv_conteo_lineas l where l.envio_id = e.id), '[]'::jsonb)
                                                     else '[]'::jsonb end)
                           from public.inv_conteo_envios e
                          where e.lugar_id = lg.id and e.fecha_conteo = v_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'),
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                    -- 285: el contenido del paquete, para «ud · 5 kg» y «¿contaste en gramos?»
                                                    'unidad_base', p.unidad_base, 'contenido_base', p.contenido_base)
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

-- ── 6. Conteo abierto de un lugar (cuerpo de la 270 + «301») ──
create or replace function public._inv_lugar_envio_abierto(p_lugar uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select e.id from public.inv_conteo_envios e
   where e.lugar_id = p_lugar and e.estado = 'vigente' and e.tipo <> 'prueba' and (e.aprobado_en is null or e.tipo = 'parcial')   -- 301: a medias sigue abierto
     and public._inv_hoy_cr() <= e.fecha_conteo + 1
   order by e.fecha_conteo desc, e.recibido_en desc limit 1
$$;

commit;
