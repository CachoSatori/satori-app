-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 323 · Reconteo a ciegas, y solo de lo dudoso                                            ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Decisión del dueño (27-dic): el reconteo es a ciegas y solo de lo dudoso.
--
-- Hasta acá, la tablet abría un lugar sin aprobar con los números anteriores, «Listo» sin teclear los mandaba de nuevo y el pedido
-- se daba por cumplido sin que nadie volviera a contar. Qué cambia:
--   · Quien pide elige productos (o todo el lugar). Cada producto pedido es una fila de `inv_conteo_reconteos`, con el número de
--     antes, quién lo pidió, el de después y quién lo contó.
--   · Un pedido se contesta SOLO con un envío que trae su id (`reconteo.pedido`). Cualquier otro envío (la app vieja, uno que estaba
--     en la cola, otra tablet) entra como siempre, pero no lo cumple: la marca pasa al envío nuevo.
--   · Las respuestas esperan en el pedido hasta que está contado TODO lo pedido. Recién ahí entra un envío nuevo: lo recontado más
--     lo que ya había, tal cual. Hasta entonces vale lo mismo que hoy (307): lo aprobado sigue valiendo, lo no aprobado no.
--   · Nada de lo que la base contesta al aparato trae el número ni la respuesta anterior de lo pedido (`_inv_lo_pedido`, una sola lista): ni la
--     lista para contar, ni «la vez pasada» (en un lugar aprobado, ese número es justo el de hoy), ni el resumen del cierre, ni las dudas, ni
--     «Lugares y orden», ni la respuesta del envío.
--   · Un producto que se dio de baja o salió del lugar no traba el pedido: queda «anulado» y se sigue con los demás.
--   · «Retirar pedido» (propuesta, a confirmar por el dueño): gerencia lo retira, también ya vencido; valen los números que estaban.
--   · «Contarlo de nuevo» desde una duda (314): el mismo envío, con `reconteo.propio`. Pedido y cumplido en el acto.
-- NO cambia cómo cierra el jefe: _inv_cierre_resumen, inv_aparato_cierre_cerrar, _inv_conteo_guardar, inv_conteo_aprobar, _inv_anclas,
-- inv_stock e inv_consumo_real quedan iguales. No escribe inv_movimientos, caja (I5) ni sagrados. Sin pg_net ni cron.
-- Vuelta atrás: scripts/sql/323_rollback.sql. Pruebas y mutaciones: scripts/sql/323_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda323$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.inv_conteo_pedir_reconteo(uuid,text)', 'cc738c5c068f42df2f8b63af63895fb1'),
      ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', '9c3edfc5b68eead259f1bbf24d1c2311'),
      ('public._inv_conteo_catalogo(text,text)', 'c793e81732d58ac9602f097f53e741f8'),
      ('public.inv_aparato_catalogo(text,text)', 'b933c2934c08dc016b848502b6504100'),
      ('public.inv_conteo_catalogo(text,text)', 'e4dee4f8669fad4aa82d2f0b59db8050'),
      ('public.inv_aparato_enviar(text,jsonb)', 'e20cbb1f7c59261a4efac1ab0af1db4d'),
      ('public.inv_conteo_enviar(text,jsonb)', '0a494711c97e5b1ef70721583e979a0c'),
      ('public.inv_aparato_vez_pasada(text,uuid,uuid,numeric)', '8d6efcbb7ea8057416c96c00f1ff2c57'),
      ('public.inv_conteo_vez_pasada(text,uuid,uuid,numeric)', '67c0236f640b7c8d4f18c0b37370e9f4'),
      ('public.inv_aparato_cierre_ver(text,text,date)', 'ea8f073b769846e252b62aa8cc953f76'),
      ('public.inv_aparato_dudas(text,text,uuid,date)', '611c2b0a25eae2d010bc9cb29097c6f7'),
      ('public.inv_aparato_lugares(text,text,uuid)', 'ed0b7237323104fbdb6fbe2283d49489'),
      ('public._inv_cierre_resumen(text,text,date)', '86d98804fd8ca2774e64b04e55450327'),
      ('public.inv_aparato_cierre_cerrar(text,text,uuid,uuid,text,boolean,jsonb,date)', 'a736eef2d1f2c264a29cd96706b94716')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '323: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
  -- después de una vuelta atrás con reconteos hechos, la tabla queda como rastro: se sigue sobre ella, si es la misma
  if to_regclass('public.inv_conteo_reconteos') is not null and (
       select md5(string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else '' end, ', ' order by a.attnum))
         from pg_attribute a where a.attrelid = to_regclass('public.inv_conteo_reconteos') and a.attnum > 0 and not a.attisdropped) is distinct from '3e6c4367a2db6dd1f93398f3f2e136cb' then
    raise exception '323: inv_conteo_reconteos ya existe y no es la de esta migración: se para sin tocar nada';
  end if;
end $guarda323$;

-- ── 1. Tabla: un producto pedido a recontar ──
-- pendiente (falta contarlo) · contado (contestado, espera a los demás) · cumplido (ya entró en un conteo) · anulado (salió del lugar)
-- retirado (gerencia retiró el pedido: `retirado_por`, y cuándo en `resuelto_en`)
create table if not exists public.inv_conteo_reconteos (
  pedido             uuid        not null,
  producto_id        uuid        not null references public.inv_productos (id),
  location_id        text        not null references public.locations (id),
  area               text        not null check (area in ('barra', 'cocina')),
  lugar_id           uuid        not null references public.inv_lugares (id),
  fecha_conteo       date        not null,
  origen             text        not null check (origen in ('gerencia', 'tablet')),
  motivo             text        not null check (length(btrim(motivo)) between 3 and 200),
  antes              numeric,                                 -- null = no tenía número
  antes_no_esta      boolean     not null default false,
  pedido_por         uuid,                                    -- perfil (gerencia)
  pedido_empleado    uuid        references public.employees (id),         -- jefe, desde la tablet
  pedido_dispositivo uuid        references public.inv_dispositivos (id),
  pedido_en          timestamptz not null default now(),
  estado             text        not null default 'pendiente' check (estado in ('pendiente', 'contado', 'cumplido', 'anulado', 'retirado')),
  cantidad           numeric     check (cantidad >= 0 and cantidad < 1000000),
  cerradas           numeric,
  fraccion           numeric,
  gramos_confirmado  boolean     not null default false,
  no_esta            boolean     not null default false,
  contado_en         timestamptz,
  empleado_id        uuid        references public.employees (id),
  dispositivo_id     uuid        references public.inv_dispositivos (id),
  perfil_id          uuid,
  envio_aparato      uuid,                                    -- el id que puso el aparato: un reintento es el mismo
  envio_id           uuid        references public.inv_conteo_envios (id),   -- el conteo en el que entró
  resuelto_en        timestamptz,
  retirado_por       uuid,                                    -- perfil (gerencia)
  primary key (pedido, producto_id),
  constraint inv_conteo_reconteos_pidio_ck check ((origen = 'gerencia') = (pedido_por is not null) and (origen = 'tablet') = (pedido_empleado is not null)),
  constraint inv_conteo_reconteos_conto_ck check (((cantidad is not null or no_esta) = (contado_en is not null)) and not (cantidad is not null and no_esta)
    and (contado_en is null) = (empleado_id is null) and (contado_en is null) = (envio_aparato is null)),
  constraint inv_conteo_reconteos_estado_ck check ((estado <> 'pendiente' or contado_en is null) and (estado not in ('contado', 'cumplido') or contado_en is not null)
    and (estado = 'cumplido') = (envio_id is not null) and (estado in ('cumplido', 'anulado', 'retirado')) = (resuelto_en is not null) and (estado = 'retirado') = (retirado_por is not null))
);
create unique index if not exists inv_conteo_reconteos_abierto_uq on public.inv_conteo_reconteos (lugar_id, fecha_conteo, producto_id) where estado in ('pendiente', 'contado');
create index if not exists inv_conteo_reconteos_fecha_idx on public.inv_conteo_reconteos (location_id, area, fecha_conteo);
comment on table public.inv_conteo_reconteos is
  '323: cada producto que se pidió volver a contar: el número de antes, quién lo pidió, el de después y quién lo contó. Sin políticas ni grants: solo por funciones.';
alter table public.inv_conteo_reconteos enable row level security;
revoke all on table public.inv_conteo_reconteos from public, anon, authenticated;

-- ── 2. Internas ──
create function public._inv_en_lugar(p_lugar uuid, p_producto uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = p_lugar and pl.producto_id = p_producto and pl.activo and p.activo)
$$;

-- LO PEDIDO: la única lista de lo que se mandó a recontar y todavía no entró en un conteo. De esto la base no le dice al aparato ni el número
-- ni la respuesta anterior; todo lo que tapa pregunta acá. Sin fecha: los pedidos que hoy se pueden contar.
create function public._inv_lo_pedido(p_lugar uuid, p_fecha date default null)
returns setof public.inv_conteo_reconteos language sql stable security definer set search_path = public, pg_temp as $$
  select r.* from public.inv_conteo_reconteos r where r.lugar_id = p_lugar and r.estado in ('pendiente', 'contado')
     and case when p_fecha is null then public._inv_hoy_cr() <= r.fecha_conteo + 1 else r.fecha_conteo = p_fecha end
$$;

-- El pedido abierto de un lugar y fecha (siempre una fila; sin pedido, todo vacío). productos: lo que falta contar · tapados: todo lo
-- pedido (también lo ya contestado que espera a los demás).
create function public._inv_reconteo_abierto(p_lugar uuid, p_fecha date, out pedido uuid, out productos jsonb, out contados bigint, out tapados uuid[])
language sql stable security definer set search_path = public, pg_temp as $$
  select (array_agg(r.pedido))[1],
         coalesce(jsonb_agg(r.producto_id order by r.producto_id) filter (where r.estado = 'pendiente' and public._inv_en_lugar(p_lugar, r.producto_id)), '[]'::jsonb),
         count(*) filter (where r.estado = 'contado'), coalesce(array_agg(r.producto_id order by r.producto_id), '{}')
    from public._inv_lo_pedido(p_lugar, p_fecha) r
$$;

-- El resumen del cierre como lo ve la tablet: lo pedido sale solo en `recontar` (el nombre), sea cual sea la respuesta que tenía: ni en lo que
-- falta, ni en lo que sale o se queda, ni en los distintos, ni en la cuenta. La huella se calcula sobre el entero.
create function public._inv_reconteo_tapar(p_resumen jsonb, p_fecha date)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  with l as (
    select x.o, x.l, rp.pedido, rp.tapados, n.nombres,
           (select count(*) from public.inv_conteo_lineas c where c.envio_id = (x.l->>'envio_id')::uuid and c.producto_id = any (rp.tapados) and public._inv_en_lugar((x.l->>'id')::uuid, c.producto_id)) as con
      from jsonb_array_elements(p_resumen->'lugares') with ordinality x(l, o) cross join lateral public._inv_reconteo_abierto((x.l->>'id')::uuid, p_fecha) rp
      cross join lateral (select coalesce(jsonb_agg(p.nombre order by p.nombre), '[]') as nombres from public.inv_productos p
                           where p.id = any (rp.tapados) and public._inv_en_lugar((x.l->>'id')::uuid, p.id)) n),
  t as (
    select l.o, case when l.pedido is null then l.l else l.l || jsonb_build_object('recontar', l.nombres, 'contados', (l.l->>'contados')::int - l.con,
             'faltan', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'faltan') with ordinality d(y, o) where not l.nombres @> y),
             'salen', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'salen') with ordinality d(y, o) where (y->>'id')::uuid <> all (l.tapados)),
             'quedan', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'quedan') with ordinality d(y, o) where (y->>'id')::uuid <> all (l.tapados)),
             'distintos', (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(l.l->'distintos') with ordinality d(y, o) where (y->>'producto_id')::uuid <> all (l.tapados))) end as l,
           l.pedido
      from l)
  select case when bool_or(t.pedido is not null) is not true then p_resumen else p_resumen || jsonb_build_object('lugares', jsonb_agg(t.l order by t.o), 'contados', sum((t.l->>'contados')::int),
           'lugares_contados', count(*) filter (where (t.l->>'contados')::int > 0 or t.l->>'estado' in ('listo', 'vale') and (t.l->>'total')::int = 0)) end from t
$$;

-- ¿Ya está todo lo pedido? Entonces entra el conteo nuevo (id p_id) y el pedido queda cumplido. Quien llama ya tiene tomado el lugar.
create function public._inv_reconteo_resolver(p_pedido uuid, p_id uuid)
returns boolean language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare u public.inv_conteo_reconteos; v public.inv_conteo_envios; v_tipo text;
begin
  -- lo que se dio de baja o salió del lugar ya no se puede contar ahí
  update public.inv_conteo_reconteos r set estado = 'anulado', resuelto_en = now()
   where r.pedido = p_pedido and r.estado in ('pendiente', 'contado') and not public._inv_en_lugar(r.lugar_id, r.producto_id);
  if exists (select 1 from public.inv_conteo_reconteos r where r.pedido = p_pedido and r.estado = 'pendiente') then return false; end if;
  select r.* into u from public.inv_conteo_reconteos r where r.pedido = p_pedido order by r.estado = 'contado' desc, r.contado_en desc nulls last, r.producto_id limit 1;
  if u.estado in ('cumplido', 'retirado') then return true; end if;
  select e.* into v from public.inv_conteo_envios e where e.lugar_id = u.lugar_id and e.fecha_conteo = u.fecha_conteo and e.estado = 'vigente' and e.tipo <> 'prueba' for update;
  if v.id is null then raise exception 'no hay un conteo para recontar en ese lugar' using errcode = 'P0001'; end if;
  if u.estado <> 'contado' then            -- no quedó nada de lo pedido en el lugar: sigue valiendo lo que había
    update public.inv_conteo_envios set reconteo_motivo = null, reconteo_por = null, reconteo_en = null
     where id = v.id and not exists (select 1 from public.inv_conteo_reconteos r where r.lugar_id = v.lugar_id and r.fecha_conteo = v.fecha_conteo and r.estado in ('pendiente', 'contado'));   -- salvo que ya haya otro pedido
    return true;
  end if;

  update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = p_id where id = v.id;
  -- completo si ya lo era (lo no pedido no se toca) o si con esto no falta ninguno
  select case when v.tipo = 'completo' or not exists (
           select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
            where pl.lugar_id = v.lugar_id and pl.activo and p.activo
              and not exists (select 1 from public.inv_conteo_reconteos r where r.pedido = p_pedido and r.estado = 'contado' and r.producto_id = pl.producto_id)
              and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v.id and l.producto_id = pl.producto_id)
              and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v.id and x.producto_id = pl.producto_id and x.estado = 'propuesto'))
         then 'completo' else 'parcial' end into v_tipo;
  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id, perfil_id, tipo, enviado_en)
  values (p_id, v.location_id, v.area, v.lugar_id, v.fecha_conteo, u.empleado_id, u.dispositivo_id, u.perfil_id, v_tipo, u.contado_en);

  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado, fuera_banda, contado_en)
  select p_id, r.producto_id, r.cantidad, r.cerradas, r.fraccion, r.gramos_confirmado,
         coalesce(b.minimo is not null and (r.cantidad < b.minimo or r.cantidad > b.maximo), false), r.contado_en
    from public.inv_conteo_reconteos r left join lateral public._inv_banda(r.lugar_id, r.producto_id) b on true
   where r.pedido = p_pedido and r.estado = 'contado' and not r.no_esta;
  insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, perfil_id, antes)
  select p_id, r.producto_id, r.contado_en, r.empleado_id, r.dispositivo_id, r.perfil_id,
         coalesce((select l.cantidad from public.inv_conteo_lineas l where l.envio_id = v.id and l.producto_id = r.producto_id),
                  (select x.antes from public.inv_conteo_no_esta x where x.envio_id = v.id and x.producto_id = r.producto_id and x.estado = 'propuesto'))
    from public.inv_conteo_reconteos r where r.pedido = p_pedido and r.estado = 'contado' and r.no_esta;

  -- lo no pedido, tal cual (las mismas reglas de la fusión de la 302)
  insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado, fuera_banda, fuera_confirmado, fuera_confirmado_por, fuera_confirmado_en, contado_en)
  select p_id, l.producto_id, l.cantidad, l.cerradas, l.fraccion, l.gramos_confirmado, l.fuera_banda, l.fuera_confirmado, l.fuera_confirmado_por, l.fuera_confirmado_en, coalesce(l.contado_en, v.recibido_en)
    from public.inv_conteo_lineas l
   where l.envio_id = v.id and public._inv_en_lugar(v.lugar_id, l.producto_id)
     and not exists (select 1 from public.inv_conteo_reconteos r where r.pedido = p_pedido and r.estado = 'contado' and r.producto_id = l.producto_id);
  insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, perfil_id, antes, estado, resuelto_por, resuelto_en)
  select p_id, x.producto_id, x.contado_en, x.empleado_id, x.dispositivo_id, x.perfil_id, x.antes, x.estado, x.resuelto_por, x.resuelto_en
    from public.inv_conteo_no_esta x
   where x.envio_id = v.id and not exists (select 1 from public.inv_conteo_reconteos r where r.pedido = p_pedido and r.estado = 'contado' and r.producto_id = x.producto_id)
     and (x.estado = 'propuesto' or x.estado = 'sacado' and not exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = v.lugar_id and pl.producto_id = x.producto_id and pl.activo));
  update public.inv_conteo_reconteos set estado = 'cumplido', envio_id = p_id, resuelto_en = now() where pedido = p_pedido and estado = 'contado';
  return true;
end $$;

-- Pedidos con algo que ya no está en el lugar: se ponen al día (nadie lo puede contar, y trabaría el lugar). Casi siempre no hay ninguno y no toma nada.
create function public._inv_reconteo_ajustar(p_local text, p_area text)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare r record;
begin
  for r in select distinct x.lugar_id, x.pedido from public.inv_conteo_reconteos x
            where x.location_id = p_local and x.area = p_area and x.estado in ('pendiente', 'contado') and public._inv_hoy_cr() <= x.fecha_conteo + 1
              and not public._inv_en_lugar(x.lugar_id, x.producto_id) order by x.lugar_id loop
    perform 1 from public.inv_lugares l where l.id = r.lugar_id for update;
    perform public._inv_reconteo_resolver(r.pedido, gen_random_uuid());
  end loop;
end $$;

-- ── 3. Recibir un envío: el contestado de un pedido, o uno normal (que pasa por _inv_conteo_guardar sin cambios) ──
create function public._inv_conteo_recibir(p_local text, p_areas text[], p_dispositivo uuid, p_perfil uuid, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_rec jsonb := case when jsonb_typeof(p_envio->'reconteo') = 'object' then p_envio->'reconteo' end;
  v_propio boolean; v_id uuid; v_emp uuid; v_lugar public.inv_lugares; v_pedido uuid; v_fecha date; v_enviado timestamptz; v_reloj timestamptz; v_hora timestamptz;
  v_res jsonb; v_prev public.inv_conteo_envios; v_desc jsonb := '[]'; v_listo boolean; v_tapar uuid[]; x record; r public.inv_conteo_reconteos;
begin
  begin
    v_id := (p_envio->>'id')::uuid; v_emp := (p_envio->>'empleado_id')::uuid; v_pedido := (v_rec->>'pedido')::uuid;
    v_enviado := (p_envio->>'enviado_en')::timestamptz; v_reloj := (p_envio->>'reloj_aparato')::timestamptz;
    select l.* into v_lugar from public.inv_lugares l where l.id = (p_envio->>'lugar_id')::uuid and l.location_id = p_local for update;
  exception when invalid_text_representation or datetime_field_overflow or invalid_datetime_format then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  v_propio := v_pedido is null and v_rec->'propio' = 'true'::jsonb;

  if v_pedido is null then
    if v_propio and exists (select 1 from public.inv_conteo_reconteos q where q.pedido = v_id) then   -- reintento de «Contarlo de nuevo»
      return jsonb_build_object('id', v_id, 'repetido', true, 'tipo', 'parcial', 'estado', 'vigente', 'descartadas', '[]'::jsonb, 'cambiadas', '[]'::jsonb, 'a_confirmar', '[]'::jsonb);
    end if;
    -- «Sí, está bien» desde una pantalla que todavía no sabe del pedido no confirma el número que se mandó a recontar
    v_tapar := array(select q.producto_id from public._inv_lo_pedido(v_lugar.id) q);
    if cardinality(v_tapar) > 0 and jsonb_typeof(p_envio->'lineas') = 'array' then
      p_envio := jsonb_set(p_envio, '{lineas}', (select coalesce(jsonb_agg(case when lower(z->>'producto_id') = any (v_tapar::text[]) then z || '{"fuera_confirmado": false}' else z end order by o), '[]')
                                                   from jsonb_array_elements(p_envio->'lineas') with ordinality y(z, o)));
    end if;
    v_res := public._inv_conteo_guardar(p_local, p_areas, p_dispositivo, p_perfil, p_envio - 'reconteo');
    select e.* into v_prev from public.inv_conteo_envios e where e.id = (v_res->>'reemplazo_a')::uuid;
    if v_prev.reconteo_en is not null and exists (select 1 from public.inv_conteo_reconteos q where q.lugar_id = v_prev.lugar_id and q.fecha_conteo = v_prev.fecha_conteo and q.estado in ('pendiente', 'contado')) then
      -- entró un conteo que no es el reconteo pedido (la app vieja, uno que estaba en la cola): no lo cumple
      if v_prev.aprobado_en is not null then
        raise exception 'ese lugar está aprobado y pidieron recontar solo algunos productos: contá primero esos (si no los ves, actualizá la app). Este envío no cambió nada' using errcode = 'P0001';
      end if;
      update public.inv_conteo_envios set reconteo_motivo = v_prev.reconteo_motivo, reconteo_por = v_prev.reconteo_por, reconteo_en = v_prev.reconteo_en where id = v_id;
    end if;
    select rp.tapados into v_tapar from public._inv_reconteo_abierto(v_lugar.id, (v_res->>'fecha_conteo')::date) rp;
    if v_propio and v_res->>'repetido' = 'false' then
      -- «Contarlo de nuevo» de una duda: lo pidió y lo contó el jefe. Queda anotado como cualquier reconteo
      insert into public.inv_conteo_reconteos (pedido, producto_id, location_id, area, lugar_id, fecha_conteo, origen, motivo, antes, antes_no_esta, pedido_empleado, pedido_dispositivo,
                                               estado, cantidad, cerradas, fraccion, gramos_confirmado, no_esta, contado_en, empleado_id, dispositivo_id, perfil_id, envio_aparato, envio_id, resuelto_en)
      select v_id, y.producto_id, e.location_id, e.area, e.lugar_id, e.fecha_conteo, 'tablet', 'Duda del conteo', l.cantidad, n.producto_id is not null, v_emp, p_dispositivo,
             'cumplido', y.cantidad, y.cerradas, y.fraccion, y.gramos, y.cantidad is null, coalesce(w.contado_en, now()), v_emp, p_dispositivo, p_perfil, v_id, e.id, now()
        from (select (z->>'producto_id')::uuid as producto_id, (z->>'cantidad')::numeric as cantidad, (z->>'cerradas')::numeric as cerradas, (z->>'fraccion')::numeric as fraccion,
                     coalesce((z->>'gramos_confirmado')::boolean, false) as gramos from jsonb_array_elements(p_envio->'lineas') z
              union select z::uuid, null, null, null, false from jsonb_array_elements_text(coalesce(p_envio->'no_esta', '[]')) z) y
        join public.inv_conteo_envios e on e.lugar_id = v_lugar.id and e.fecha_conteo = (v_res->>'fecha_conteo')::date and e.estado = 'vigente' and e.tipo <> 'prueba'
        left join public.inv_conteo_lineas w on w.envio_id = e.id and w.producto_id = y.producto_id
        left join public.inv_conteo_lineas l on l.envio_id = coalesce(v_prev.id, e.id) and l.producto_id = y.producto_id
        left join public.inv_conteo_no_esta n on n.envio_id = coalesce(v_prev.id, e.id) and n.producto_id = y.producto_id and n.estado = 'propuesto'
       where y.producto_id <> all (v_tapar) and not exists (select 1 from jsonb_array_elements(v_res->'descartadas') k where (k->>'producto_id')::uuid = y.producto_id);
      v_tapar := v_tapar || array(select q.producto_id from public.inv_conteo_reconteos q where q.pedido = v_id);
    end if;
    -- de lo que se recuenta, ni «la vez pasada», ni el número que se cambió, ni cuántos números había
    return case when cardinality(v_tapar) = 0 then v_res else v_res - 'fusionadas' || jsonb_build_object(
      'a_confirmar', (select coalesce(jsonb_agg(k), '[]') from jsonb_array_elements(v_res->'a_confirmar') k where (k->>'producto_id')::uuid <> all (v_tapar)),
      'cambiadas', (select coalesce(jsonb_agg(k), '[]') from jsonb_array_elements(v_res->'cambiadas') k where (k->>'producto_id')::uuid <> all (v_tapar))) end;
  end if;

  -- ── contestado de un pedido ──
  if v_id is null or v_emp is null or jsonb_typeof(p_envio->'lineas') is distinct from 'array' or jsonb_typeof(coalesce(p_envio->'no_esta', '[]')) <> 'array' then
    raise exception 'envío incompleto: falta id, empleado o líneas' using errcode = '22023';
  end if;
  if v_lugar.id is null then raise exception 'el lugar no existe en este local' using errcode = '42501'; end if;
  if (v_lugar.area = any (p_areas)) is not true then raise exception 'este aparato no está habilitado para el área %', v_lugar.area using errcode = '42501'; end if;
  select q.fecha_conteo into v_fecha from public.inv_conteo_reconteos q where q.pedido = v_pedido and q.lugar_id = v_lugar.id limit 1;
  if not found then raise exception 'ese pedido de reconteo no es de este lugar' using errcode = '22023'; end if;
  if not exists (select 1 from public._inv_conteo_empleados(p_local) z where z.id = v_emp) then
    raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
  end if;
  -- la hora del dato, como la 267 y la 271: la del servidor menos lo que esperó en el aparato
  begin
    v_hora := case when v_enviado is null then now() when v_reloj is null then least(v_enviado, now()) else now() - greatest(v_reloj - v_enviado, interval '0') end;
  exception when datetime_field_overflow or interval_field_overflow then v_hora := null; end;
  if v_hora is null or not isfinite(v_hora) then raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023'; end if;

  if exists (select 1 from public.inv_conteo_envios e where e.id = v_id) or exists (select 1 from public.inv_conteo_reconteos q where q.pedido = v_pedido and q.envio_aparato = v_id) then
    return jsonb_build_object('id', v_id, 'repetido', true, 'tipo', 'parcial', 'estado', 'vigente', 'fecha_conteo', v_fecha, 'reconteo', true, 'descartadas', '[]'::jsonb, 'cambiadas', '[]'::jsonb, 'a_confirmar', '[]'::jsonb,
      'cumplido', not exists (select 1 from public.inv_conteo_reconteos q where q.pedido = v_pedido and q.estado in ('pendiente', 'contado')));
  end if;
  if public._inv_hoy_cr() > v_fecha + 1 then
    raise exception 'la fecha de conteo % ya cerró (se puede enviar hasta el día siguiente)', v_fecha using errcode = 'P0001';
  end if;
  begin
    for x in select (z->>'producto_id')::uuid as producto_id, (z->>'cantidad')::numeric as cantidad, (z->>'cerradas')::numeric as cerradas, (z->>'fraccion')::numeric as fraccion,
                    coalesce((z->>'gramos_confirmado')::boolean, false) as gramos, false as no_esta from jsonb_array_elements(p_envio->'lineas') z
             union all select z::uuid, null, null, null, false, true from jsonb_array_elements_text(coalesce(p_envio->'no_esta', '[]')) z order by 1 loop
      if x.producto_id is null or (x.no_esta or x.cantidad >= 0 and x.cantidad < 1000000) is not true then
        raise exception 'una línea viene vacía: vacío no es cero, no se manda' using errcode = '22023';
      end if;
      select q.* into r from public.inv_conteo_reconteos q where q.pedido = v_pedido and q.producto_id = x.producto_id;
      if not found then raise exception 'un producto no es de los que pidieron recontar: actualizá la lista' using errcode = '22023'; end if;
      if r.envio_aparato = v_id then raise exception 'un producto viene dos veces: elegí una sola respuesta' using errcode = '22023'; end if;
      if r.estado = 'retirado' then              -- lo contó sin saber que lo habían retirado: vale el número que estaba, y se le avisa
        v_desc := v_desc || jsonb_build_object('producto_id', x.producto_id, 'nombre', (select p.nombre from public.inv_productos p where p.id = x.producto_id), 'motivo', 'ya_no_pedido');
      elsif r.estado in ('pendiente', 'contado') and not public._inv_en_lugar(v_lugar.id, x.producto_id) or r.estado = 'anulado' then
        v_desc := v_desc || jsonb_build_object('producto_id', x.producto_id, 'nombre', (select p.nombre from public.inv_productos p where p.id = x.producto_id), 'motivo', 'ya_no_esta');
      elsif r.estado = 'cumplido' or r.estado = 'contado' and r.contado_en > v_hora then
        if (r.cantidad, r.no_esta) is distinct from (x.cantidad, x.no_esta) then                    -- otra persona lo recontó antes de que esto llegara
          v_desc := v_desc || jsonb_build_object('producto_id', x.producto_id, 'nombre', (select p.nombre from public.inv_productos p where p.id = x.producto_id), 'motivo', 'ya_recontado');
        end if;
      else
        update public.inv_conteo_reconteos q set estado = 'contado', cantidad = x.cantidad, cerradas = x.cerradas, fraccion = x.fraccion, gramos_confirmado = x.gramos, no_esta = x.no_esta,
               contado_en = v_hora, empleado_id = v_emp, dispositivo_id = p_dispositivo, perfil_id = p_perfil, envio_aparato = v_id where q.pedido = v_pedido and q.producto_id = x.producto_id;
      end if;
    end loop;
  exception when invalid_text_representation or numeric_value_out_of_range then
    raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
  end;
  v_listo := public._inv_reconteo_resolver(v_pedido, v_id);
  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', coalesce((select e.tipo from public.inv_conteo_envios e where e.id = v_id), 'parcial'), 'estado', 'vigente', 'fecha_conteo', v_fecha,
    'reconteo', true, 'cumplido', v_listo, 'faltan', (select count(*) from public.inv_conteo_reconteos q where q.pedido = v_pedido and q.estado = 'pendiente'),
    'viejas', jsonb_array_length(v_desc), 'descartadas', v_desc, 'cambiadas', '[]'::jsonb, 'a_confirmar', '[]'::jsonb);
end $$;

create or replace function public.inv_aparato_enviar(p_credencial text, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  return public._inv_conteo_recibir(d.location_id, d.areas, d.id, null, p_envio);   -- 323
end $$;

-- (cuerpo de la 254 + «323»)
create or replace function public.inv_conteo_enviar(p_local text, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare v_areas text[]; v_area text;
begin
  -- 254: solo las áreas que la sesión cuenta (antes, Barra y Cocina para todos)
  select coalesce(array_agg(a order by a), array[]::text[]) into v_areas
    from unnest(array['barra', 'cocina']) a where public._inv_puede_contar_area(p_local, a);
  if cardinality(v_areas) = 0 then
    raise exception 'sin acceso al conteo de este local' using errcode = '42501';
  end if;
  begin
    select lg.area into v_area from public.inv_lugares lg where lg.id = (p_envio->>'lugar_id')::uuid and lg.location_id = p_local;
  exception when others then
    raise exception 'envío ilegible (lugar)' using errcode = '22023';
  end;
  if v_area is not null and not (v_area = any (v_areas)) then
    raise exception 'no contás % en este local: cuentan los de esa área, su jefe y la gerencia', v_area using errcode = '42501';
  end if;
  return public._inv_conteo_recibir(p_local, v_areas, null, auth.uid(), p_envio);   -- 323
end $$;

-- ── 4. Lo que lee el aparato, sin el número de lo pedido ──
-- Lista para contar (cuerpo de la 302 + «323»)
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
    'acepta_no_esta', true,   -- 302: esta base guarda «No está en este lugar» (la app lo ofrece solo si viene)
    'empleados', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.nombre, x.id)
                             from public._inv_conteo_empleados(p_local) x), '[]'::jsonb),
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null and e.tipo <> 'parcial', -- 301: «aprobado» = lugar cerrado; a medias se sigue contando
                                                  
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo
                                                     || case when rp.pedido is not null then ' · Para recontar, actualizá la app' else '' end, -- 254 · 323: la app nueva lee `pedido`; esto lo ve solo la vieja
                                                   'pedido', case when rp.pedido is not null then jsonb_build_object('id', rp.pedido, 'motivo', e.reconteo_motivo, 'contados', rp.contados,   -- 323: qué se recuenta
                                                     'productos', rp.productos, 'tapados', to_jsonb(rp.tapados)) end,
                                                   -- 267: lo ya contado hoy (sin aprobar), para que la pantalla lo muestre al reabrir
                                                   'lineas', case when e.aprobado_en is null or e.tipo = 'parcial' then coalesce((
                                                     select jsonb_agg(jsonb_build_object('producto_id', l.producto_id,
                                                              'cantidad', l.cantidad, 'cerradas', l.cerradas, 'fraccion', l.fraccion,
                                                              'gramos_confirmado', l.gramos_confirmado,
                                                              'fuera_confirmado', l.fuera_confirmado) order by l.producto_id)
                                                       from public.inv_conteo_lineas l where l.envio_id = e.id and l.producto_id <> all (rp.tapados)), '[]'::jsonb)   -- 323: de lo pedido no viaja el número
                                                     else '[]'::jsonb end,
                                                   -- 302: los que hoy ya respondieron «No está en este lugar» (sin aprobar)
                                                   'no_esta', coalesce((select jsonb_agg(x.producto_id order by x.producto_id) from public.inv_conteo_no_esta x
                                                                         where x.envio_id = e.id and x.estado = 'propuesto' and x.producto_id <> all (rp.tapados)), '[]'::jsonb))
                           from public.inv_conteo_envios e cross join lateral public._inv_reconteo_abierto(e.lugar_id, e.fecha_conteo) rp   -- 323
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

create or replace function public.inv_aparato_catalogo(p_credencial text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial);
begin
  if not (p_area = any (d.areas)) then
    raise exception 'este aparato no está habilitado para el área %', p_area using errcode = '42501';
  end if;
  perform public._inv_reconteo_ajustar(d.location_id, p_area);   -- 323
  return public._inv_conteo_catalogo(d.location_id, p_area);
end $$;

-- (cuerpo de la 254 + «323»: pasa de stable a volatile, porque pone al día los pedidos)
create or replace function public.inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_puede_contar_area(p_local, p_area) then   -- 254: por área
    raise exception 'no contás % en este local: cuentan los de esa área, su jefe y la gerencia', coalesce(p_area, '?')
      using errcode = '42501';
  end if;
  perform public._inv_reconteo_ajustar(p_local, p_area);   -- 323
  return public._inv_conteo_catalogo(p_local, p_area);
end $$;

-- «La vez pasada» (cuerpos de la 244 y la 247 + «323»)
create or replace function public.inv_aparato_vez_pasada(p_credencial text, p_lugar uuid, p_producto uuid, p_valor numeric)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_aparato(p_credencial); lg public.inv_lugares; b record;
begin
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.location_id <> d.location_id or not (lg.area = any (d.areas)) then
    raise exception 'el lugar no es de este aparato' using errcode = '42501';
  end if;
  -- 323: de lo pedido a recontar no se dice nada: en un lugar aprobado, «la vez pasada» es justo el número que se manda a recontar
  if exists (select 1 from public._inv_lo_pedido(p_lugar) r where r.producto_id = p_producto) then
    return jsonb_build_object('fuera', false);
  end if;
  select * into b from public._inv_banda(p_lugar, p_producto);
  if b.minimo is null or p_valor is null or (p_valor >= b.minimo and p_valor <= b.maximo) then
    return jsonb_build_object('fuera', false);
  end if;
  return jsonb_build_object('fuera', true, 'fecha', b.fecha, 'cantidad', b.cantidad);
end $$;
create or replace function public.inv_conteo_vez_pasada(p_local text, p_lugar uuid, p_producto uuid, p_valor numeric)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare lg public.inv_lugares; b record;
begin
  if not public._inv_puede_contar(p_local) then
    raise exception 'sin acceso al conteo de este local' using errcode = '42501';
  end if;
  select * into lg from public.inv_lugares where id = p_lugar;
  if not found or lg.location_id <> p_local then
    raise exception 'el lugar no es de este local' using errcode = '42501';
  end if;
  if not public._inv_ve_vez_pasada(p_local, lg.area) then
    raise exception 'no ves la vez pasada de % en este local', lg.area using errcode = '42501';
  end if;
  -- 323: de lo pedido a recontar no se dice nada: en un lugar aprobado, «la vez pasada» es justo el número que se manda a recontar
  if exists (select 1 from public._inv_lo_pedido(p_lugar) r where r.producto_id = p_producto) then
    return jsonb_build_object('fuera', false);
  end if;
  select * into b from public._inv_banda(p_lugar, p_producto);
  if b.minimo is null or p_valor is null or (p_valor >= b.minimo and p_valor <= b.maximo) then
    return jsonb_build_object('fuera', false);
  end if;
  return jsonb_build_object('fuera', true, 'fecha', b.fecha, 'cantidad', b.cantidad);
end $$;

-- Qué falta para cerrar (cuerpo de la 307 + «323»): la huella y lo que hace el cierre no cambian
create or replace function public.inv_aparato_cierre_ver(p_credencial text, p_area text, p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area); v_fecha date; v_res jsonb; v_ant jsonb;
begin
  select f.fecha into v_fecha from public._inv_cierre_fechas(d.location_id, p_area) f where case when p_fecha is null then f.actual else f.fecha = p_fecha end;
  v_ant := case when p_fecha is null then (
    select jsonb_build_object('fecha', f.fecha) from public._inv_cierre_fechas(d.location_id, p_area) f
     where not f.actual and public._inv_cierre_abierto(d.location_id, p_area, f.fecha)) end;
  if v_fecha is null then return jsonb_build_object('disponible', false, 'anterior', v_ant); end if;
  v_res := public._inv_cierre_resumen(d.location_id, p_area, v_fecha);
  return jsonb_build_object('disponible', true, 'fecha', v_fecha, 'resumen', public._inv_reconteo_tapar(v_res, v_fecha), 'huella', md5(v_res::text),
    'se_puede_contar', public._inv_cierre_contable(v_fecha), 'anterior', v_ant,
    'cierre', public._inv_cierre_json(public._inv_cierre_ultimo(d.location_id, p_area, v_fecha)),
    'jefes', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'nombre', j.nombre) order by j.nombre, j.id)
                         from public._inv_cierre_jefes(d.location_id, p_area) j), '[]'::jsonb));
end $$;

-- Dudas del conteo (cuerpo de la 314 + «323»)
create or replace function public.inv_aparato_dudas(p_credencial text, p_area text, p_empleado uuid, p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos; v_local text; v_fecha date; v jsonb; v_ids uuid[]; v_pedidos uuid[];
begin
  -- La cuenta va ANTES de la llave: _inv_aparato deja tomada la fila del aparato hasta terminar, y «Cerrar» desde la misma tablet
  -- esperaría a que esto acabe. Esta primera mirada no decide nada: sin la llave de abajo no se guarda ni sale nada.
  select a.location_id into v_local from public.inv_dispositivos a
   where a.huella = encode(sha256(convert_to(p_credencial, 'UTF8')), 'hex') and p_area = any (a.areas) and exists (select 1 from public._inv_cierre_jefes(a.location_id, p_area) j where j.id = p_empleado);
  select f.fecha into v_fecha from public._inv_cierre_fechas(v_local, p_area) f where case when p_fecha is null then f.actual else f.fecha = p_fecha end;
  if v_fecha is not null then v := public._inv_dudas_calcular(v_local, p_area, v_fecha); end if;
  d := public._inv_dudas_jefe(p_credencial, p_area, p_empleado);
  if v is null then return jsonb_build_object('disponible', false); end if;
  perform public._inv_dudas_guardar(d.location_id, p_area, v_fecha, v);
  v_pedidos := array(select r.producto_id from public.inv_lugares lg cross join lateral public._inv_lo_pedido(lg.id, v_fecha) r where lg.location_id = d.location_id);   -- 323
  v_ids := array(select q.id from public.inv_conteo_dudas q where q.location_id = d.location_id and q.area = p_area and q.fecha_b = v_fecha
                    and q.para = 'jefe' and q.estado in ('abierta', 'contestada')
                    -- 323: de lo que gerencia mandó a recontar no se pregunta (la pregunta dice el número): vuelve a salir cuando llegue el nuevo
                    and q.producto_id <> all (v_pedidos) order by q.puesto, q.id limit 5);
  update public.inv_conteo_dudas set vista_en = now() where id = any (v_ids) and vista_en is null;
  return jsonb_build_object('disponible', true, 'fecha', v_fecha, 'anterior', v->'anterior', 'ceros', v->'ceros',
    'dudas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', q.id, 'clase', q.clase, 'huella', q.huella, 'producto_id', q.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
        'lugar_id', q.lugar_id, 'lugar', lg.nombre, 'en_lugar', q.datos->'en_lugar',
        'habia', q.datos->'habia', 'entro', q.datos->'entro', 'quedo', q.datos->'quedo', 'serie', q.datos->'serie', 'lugares', q.datos->'lugares',
        'compra_antes', case when jsonb_typeof(q.datos->'compra_antes') = 'object'
                             then jsonb_build_object('cantidad', q.datos->'compra_antes'->'cantidad', 'fecha', q.datos->'compra_antes'->'fecha') end,
        'causa', q.causa, 'cantidad', q.cantidad, 'otro_producto', o.nombre, 'contesto', e.nombre, 'contestada_en', q.contestada_en) order by q.puesto, q.id)
      from public.inv_conteo_dudas q join public.inv_productos p on p.id = q.producto_id
      left join public.inv_lugares lg on lg.id = q.lugar_id left join public.inv_productos o on o.id = q.otro_producto_id
      left join public._inv_conteo_empleados(d.location_id) e on e.id = q.contesto_empleado
     where q.id = any (v_ids)), '[]'::jsonb));
end $$;

-- «Lugares y orden» (cuerpo de la 270 + «323»): decía si lo pedido tenía número o no
create or replace function public.inv_aparato_lugares(p_credencial text, p_area text, p_empleado uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_lugares_aparato(p_credencial, p_area, p_empleado);
begin
  return jsonb_build_object(
    'local', d.location_id, 'area', p_area,
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'conteo_abierto', ab.id is not null,
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                     'contado', exists (select 1 from public.inv_conteo_lineas l
                                                                         where l.envio_id = ab.id and l.producto_id = p.id)
                                                                or ab.id is not null and p.id = any (tp.ids))   -- 323: lo pedido figura igual, tenga número o no
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
        left join lateral (select public._inv_lugar_envio_abierto(lg.id) as id) ab on true
        left join lateral (select coalesce(array_agg(r.producto_id), '{}') as ids from public._inv_lo_pedido(lg.id) r) tp on true   -- 323
       where lg.location_id = d.location_id and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

-- ── 5. Gerencia: pedir (qué productos, o todo el lugar) y ver antes → después ──
-- Cuerpo de la 307 + «323». Firma nueva: p_productos; null = todo el lugar (así llama la app vieja). Pedir de nuevo antes de que se cumpla
-- SUMA productos al mismo pedido; lo que ya estaba pedido queda como está.
drop function public.inv_conteo_pedir_reconteo(uuid, text);
create function public.inv_conteo_pedir_reconteo(p_envio uuid, p_motivo text, p_productos uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_motivo text := btrim(coalesce(p_motivo, '')); v_pedido uuid; v_n int; v_sumo text; v_nuevo uuid := gen_random_uuid();   -- en una variable: dentro del insert daría uno por fila
begin
  -- 323: el lugar primero (mismo orden de candados que _inv_conteo_guardar)
  perform 1 from public.inv_lugares l where l.id = (select x.lugar_id from public.inv_conteo_envios x where x.id = p_envio) for update;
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
  if p_productos is not null and (cardinality(p_productos) = 0 or exists (select 1 from unnest(p_productos) x where public._inv_en_lugar(e.lugar_id, x) is not true)) then
    raise exception 'elegí productos que estén en el lugar: actualizá la lista' using errcode = '22023';
  end if;

  select rp.pedido into v_pedido from public._inv_reconteo_abierto(e.lugar_id, e.fecha_conteo) rp;
  insert into public.inv_conteo_reconteos (pedido, producto_id, location_id, area, lugar_id, fecha_conteo, origen, motivo, antes, antes_no_esta, pedido_por)
  select coalesce(v_pedido, v_nuevo), pl.producto_id, e.location_id, e.area, e.lugar_id, e.fecha_conteo, 'gerencia', v_motivo,
         (select l.cantidad from public.inv_conteo_lineas l where l.envio_id = e.id and l.producto_id = pl.producto_id),
         exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = e.id and x.producto_id = pl.producto_id and x.estado = 'propuesto'), auth.uid()
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = e.lugar_id and pl.activo and p.activo and (p_productos is null or pl.producto_id = any (p_productos))
  on conflict (pedido, producto_id) do update set estado = 'pendiente', resuelto_en = null, motivo = excluded.motivo, pedido_por = excluded.pedido_por, pedido_en = now(),   -- había salido del lugar y volvió
         antes = excluded.antes, antes_no_esta = excluded.antes_no_esta, cantidad = null, cerradas = null, fraccion = null, gramos_confirmado = false, no_esta = false,
         contado_en = null, empleado_id = null, dispositivo_id = null, perfil_id = null, envio_aparato = null
   where inv_conteo_reconteos.estado = 'anulado';
  get diagnostics v_n = row_count;
  if v_n = 0 and v_pedido is null then raise exception 'ese lugar no tiene productos para recontar' using errcode = 'P0001'; end if;
  if v_n = 0 then    -- repetido: todo eso ya estaba pedido
    return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', true, 'motivo', e.reconteo_motivo, 'aprobado', e.aprobado_en is not null, 'agregados', 0);
  end if;
  v_sumo := case when v_pedido is null or position(v_motivo in e.reconteo_motivo) > 0 then null else e.reconteo_motivo || ' · ' || v_motivo end;
  update public.inv_conteo_envios set reconteo_motivo = case when v_pedido is null then v_motivo when length(v_sumo) <= 200 then v_sumo else reconteo_motivo end,
         reconteo_por = case when v_pedido is null then auth.uid() else reconteo_por end, reconteo_en = case when v_pedido is null then now() else reconteo_en end
   where id = p_envio returning reconteo_motivo into v_motivo;
  -- 307: con el área cerrada, pedir reconteo la reabre (el jefe la vuelve a cerrar cuando llegue el nuevo)
  update public.inv_conteo_cierres c set reabierto_en = now(), reabierto_por = auth.uid(), reabierto_motivo = v_motivo
   where c.id = (public._inv_cierre_ultimo(e.location_id, e.area, e.fecha_conteo)).id and c.reabierto_en is null;
  return jsonb_build_object('id', e.id, 'reconteo', true, 'repetido', false, 'motivo', v_motivo, 'aprobado', e.aprobado_en is not null, 'agregados', v_n);
end $$;

-- «Retirar pedido» (gerencia: los mismos que lo piden). También con la fecha ya cerrada: es la salida de un pedido que nadie contestó a tiempo.
-- Valen los números que estaban, como estaban (aprobado o no); lo recontado a medias no entra y queda anotado, con quién lo retiró y cuándo.
create function public.inv_conteo_retirar_reconteo(p_envio uuid)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int; v_pedido uuid := gen_random_uuid();
begin
  perform 1 from public.inv_lugares l where l.id = (select x.lugar_id from public.inv_conteo_envios x where x.id = p_envio) for update;
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if public._inv_conteo_gerencia(e.location_id) is not true then
    raise exception 'retira el pedido el owner, el contador o el manager del local' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese conteo fue reemplazado por uno más nuevo: actualizá y miralo de nuevo' using errcode = 'P0001'; end if;
  if e.reconteo_en is null then return jsonb_build_object('id', e.id, 'retirado', false, 'productos', 0); end if;   -- ya se cumplió o ya lo retiraron
  update public.inv_conteo_reconteos r set estado = 'retirado', retirado_por = auth.uid(), resuelto_en = now()
   where r.lugar_id = e.lugar_id and r.fecha_conteo = e.fecha_conteo and r.estado in ('pendiente', 'contado');
  get diagnostics v_n = row_count;
  if v_n = 0 then            -- un pedido de antes de la 323 que ya había vencido: no tenía filas; quedan ahora, retiradas
    insert into public.inv_conteo_reconteos (pedido, producto_id, location_id, area, lugar_id, fecha_conteo, origen, motivo, antes, pedido_por, pedido_en, estado, retirado_por, resuelto_en)
    select v_pedido, l.producto_id, e.location_id, e.area, e.lugar_id, e.fecha_conteo, 'gerencia', e.reconteo_motivo, l.cantidad, coalesce(e.reconteo_por, auth.uid()), e.reconteo_en, 'retirado', auth.uid(), now()
      from public.inv_conteo_lineas l where l.envio_id = e.id;
    get diagnostics v_n = row_count;
  end if;
  update public.inv_conteo_envios set reconteo_motivo = null, reconteo_por = null, reconteo_en = null where id = e.id;
  return jsonb_build_object('id', e.id, 'retirado', true, 'productos', v_n, 'aprobado', e.aprobado_en is not null);
end $$;

create function public.inv_conteo_reconteos(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if public._inv_conteo_gerencia(p_local) is not true then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'pedido', r.pedido, 'lugar_id', r.lugar_id, 'lugar', lg.nombre, 'producto_id', r.producto_id, 'nombre', p.nombre, 'unidad', p.unidad, 'estado', r.estado, 'origen', r.origen, 'motivo', r.motivo,
      'antes', trim_scale(r.antes), 'antes_no_esta', r.antes_no_esta, 'despues', trim_scale(r.cantidad), 'despues_no_esta', r.no_esta,
      'pidio', coalesce((select pr.full_name from public.profiles pr where pr.id = r.pedido_por), (select x.full_name from public.employees x where x.id = r.pedido_empleado)), 'pidio_en', r.pedido_en,
      'conto', (select x.full_name from public.employees x where x.id = r.empleado_id), 'conto_en', r.contado_en, 'aparato', (select d.nombre from public.inv_dispositivos d where d.id = r.dispositivo_id),
      'retiro', (select pr.full_name from public.profiles pr where pr.id = r.retirado_por), 'retiro_en', case when r.estado = 'retirado' then r.resuelto_en end)
      order by r.pedido_en desc, r.pedido, p.nombre, p.id)
    from public.inv_conteo_reconteos r join public.inv_productos p on p.id = r.producto_id join public.inv_lugares lg on lg.id = r.lugar_id
   where r.location_id = p_local and r.area = p_area and r.fecha_conteo = p_fecha), '[]'::jsonb);
end $$;

-- ── 6. Los pedidos de antes de la 323 que todavía se pueden contar: todo el lugar, como se pidieron ──
-- Si hubo una vuelta atrás: un pedido que quedó abierto sigue, con lo ya contestado, si en el lugar sigue ESE pedido; si mientras tanto lo contaron
-- entero o lo pidieron de nuevo, el de antes queda sin efecto (no se borra).
update public.inv_conteo_reconteos r set estado = 'anulado', resuelto_en = now()
 where r.estado in ('pendiente', 'contado')
   and not exists (select 1 from public.inv_conteo_envios e where e.lugar_id = r.lugar_id and e.fecha_conteo = r.fecha_conteo and e.estado = 'vigente' and e.tipo <> 'prueba'
                      and e.reconteo_en <= (select min(q.pedido_en) from public.inv_conteo_reconteos q where q.pedido = r.pedido));
insert into public.inv_conteo_reconteos (pedido, producto_id, location_id, area, lugar_id, fecha_conteo, origen, motivo, antes, antes_no_esta, pedido_por, pedido_en)
select e.nuevo, pl.producto_id, e.location_id, e.area, e.lugar_id, e.fecha_conteo, 'gerencia', e.reconteo_motivo, l.cantidad, n.producto_id is not null, e.reconteo_por, e.reconteo_en
  from (select x.*, gen_random_uuid() as nuevo from public.inv_conteo_envios x
         where x.estado = 'vigente' and x.tipo <> 'prueba' and x.reconteo_en is not null and public._inv_hoy_cr() <= x.fecha_conteo + 1
           and not exists (select 1 from public._inv_lo_pedido(x.lugar_id, x.fecha_conteo)) offset 0) e
  join public.inv_producto_lugar pl on pl.lugar_id = e.lugar_id and pl.activo join public.inv_productos p on p.id = pl.producto_id and p.activo
  left join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = pl.producto_id
  left join public.inv_conteo_no_esta n on n.envio_id = e.id and n.producto_id = pl.producto_id and n.estado = 'propuesto';

-- ── 7. Permisos de ejecución ──
do $acl323$
declare f text;
begin
  foreach f in array array['_inv_en_lugar(uuid,uuid)', '_inv_lo_pedido(uuid,date)', '_inv_reconteo_abierto(uuid,date)', '_inv_reconteo_tapar(jsonb,date)', '_inv_reconteo_resolver(uuid,uuid)', '_inv_reconteo_ajustar(text,text)',
      '_inv_conteo_recibir(text,text[],uuid,uuid,jsonb)', 'inv_conteo_pedir_reconteo(uuid,text,uuid[])', 'inv_conteo_retirar_reconteo(uuid)', 'inv_conteo_reconteos(text,text,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $acl323$;
grant execute on function public.inv_conteo_pedir_reconteo(uuid, text, uuid[]) to authenticated;
grant execute on function public.inv_conteo_retirar_reconteo(uuid) to authenticated;
grant execute on function public.inv_conteo_reconteos(text, text, date) to authenticated;

commit;
