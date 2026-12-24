-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 314 · Dudas del conteo (PR 1): lo raro se pregunta al jefe del área ANTES de cerrar      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Spec: docs/specs/SPEC-dudas-del-conteo.md (decidida el 24-dic).
--
-- Tres clases de duda, contra el conteo anterior del área (21 días o menos):
--   · lugar_sin_numero: el lugar tenía cantidad, hoy no tiene número y nadie dijo «no está acá»
--   · subio: quedó > había + entró + margen de medida
--   · bajo: sin compras en el período, quedó un tercio o menos, y quedó algo
-- Se mira el TOTAL del producto, no el lugar: una botella que pasa de un lugar a otro no es duda.
-- La confirmación «Sí, son N» de quien cuenta (247) no se mira: no cierra una duda. La cierran un reconteo, una compra o el jefe.
--
-- Nunca cambia un número: escribe SOLO inv_conteo_dudas. No toca las funciones de la 307 ni es paso del cierre: si esto falla o
-- tarda, el conteo cierra igual. No escribe conteos, inv_movimientos, inv_stock, inv_consumo_real, caja (I5) ni sagrados. Sin pg_net ni cron.
-- El orden de las dudas usa plata; ninguna columna ni respuesta la lleva (`puesto` es solo el lugar en la fila). Tampoco proveedor.
-- Con qué cierre quedó cada duda no se guarda: es el de su local, área y fecha (inv_conteo_cierres).
-- Vuelta atrás: scripts/sql/314_rollback.sql. Pruebas y mutaciones: scripts/sql/314_pruebas.py.

begin;

-- ── 0. Guarda ──
do $guarda314$
declare v text;
begin
  select string_agg(f, ', ') into v from unnest(array['_inv_cierre_aparato(text,text)', '_inv_cierre_fechas(text,text)', '_inv_cierre_jefes(text,text)',
      '_inv_conteo_empleados(text)', '_inv_conteo_gerencia(text)', '_inv_compartidos(text)', '_inv_area_admite(text,text)']) f
   where to_regprocedure('public.' || f) is null;
  if v is not null or to_regclass('public.inv_conteo_cierres') is null or to_regclass('public.inv_conteo_no_esta') is null then
    raise exception '314: falta lo de antes (302, 304 o 307): %. Se para sin tocar nada', coalesce(v, 'tablas');
  end if;
  if to_regclass('public.inv_conteo_dudas') is not null then
    raise exception '314: inv_conteo_dudas ya existe: se para sin tocar nada';
  end if;
end $guarda314$;

-- ── 1. Tabla ──
create table public.inv_conteo_dudas (
  id                uuid        primary key,                 -- sale de local, área, fecha, producto, lugar y clase: recalcular no duplica
  location_id       text        not null references public.locations (id),
  area              text        not null check (area in ('barra', 'cocina')),
  fecha_a           date        not null,
  fecha_b           date        not null,
  producto_id       uuid        not null references public.inv_productos (id),
  lugar_id          uuid        references public.inv_lugares (id),
  clase             text        not null check (clase in ('lugar_sin_numero', 'subio', 'bajo')),
  para              text        not null check (para in ('jefe', 'gerencia')),
  para_motivo       text        check (para_motivo in ('mismo_dia', 'nunca_comprado', 'dos_areas')),
  puesto            integer     not null,                    -- 1 = la primera. Se ordena por plata, pero la plata no se guarda
  datos             jsonb       not null,                    -- la foto, en cantidades
  huella            text        not null,                    -- de los números que se preguntaron: si cambia, se vuelve a preguntar
  estado            text        not null default 'abierta' check (estado in ('abierta', 'contestada', 'resuelta', 'anulada')),
  causa             text        check (causa in ('llego', 'antes_mal', 'otro_producto', 'otra_unidad', 'se_uso', 'se_rompio', 'no_esta', 'no_se')),
  cantidad          numeric     check (cantidad > 0 and cantidad < 1000000),
  otro_producto_id  uuid        references public.inv_productos (id),
  contesto_empleado uuid        references public.employees (id),
  contesto_aparato  uuid        references public.inv_dispositivos (id),
  contestada_en     timestamptz,
  resuelta_como     text        check (resuelta_como in ('reconteo', 'compra', 'otro_dato', 'producto_de_baja')),
  resuelta_en       timestamptz,
  resuelta_datos    jsonb,
  vista_en          timestamptz,                             -- la primera vez que le salió al jefe (hasta 5 por área)
  historia          jsonb       not null default '[]' check (jsonb_typeof(historia) = 'array'),   -- respuestas que ya no valen: solo se agrega
  creada_en         timestamptz not null default now(),
  constraint inv_conteo_dudas_lugar_ck check ((clase = 'lugar_sin_numero') = (lugar_id is not null)),
  constraint inv_conteo_dudas_causa_ck check ((causa is null) = (contestada_en is null) and (causa is null) = (contesto_empleado is null)
    and (cantidad is null or causa = 'se_rompio') and (otro_producto_id is not null) = coalesce(causa = 'otro_producto', false)),
  constraint inv_conteo_dudas_estado_ck check ((estado <> 'contestada' or causa is not null) and (estado <> 'abierta' or causa is null)
    and (estado in ('resuelta', 'anulada')) = (resuelta_en is not null) and (resuelta_en is null) = (resuelta_como is null))
);
create index inv_conteo_dudas_conteo_idx on public.inv_conteo_dudas (location_id, area, fecha_b);
comment on table public.inv_conteo_dudas is
  '314: «en este conteo, este producto dio para preguntar, y esto se contestó». Sin plata ni proveedor. Una respuesta es una nota: nunca cambia un número. Sin políticas ni grants: solo por funciones.';
alter table public.inv_conteo_dudas enable row level security;
revoke all on table public.inv_conteo_dudas from public, anon, authenticated;

-- ── 2. Internas ──
-- Margen de medida: única definición (spec §2.2). p_total = había + entró; p_lecturas = lugares leídos en los dos conteos.
create function public._inv_margen_medida(p_unidad text, p_total numeric, p_lecturas bigint)
returns numeric language sql immutable set search_path = public, pg_temp as $$
  select case when p_unidad in ('botella', 'litro', 'galon', 'cubeta') then greatest(0.25, p_lecturas / 8.0)
              when p_unidad = 'g' then greatest(100, p_total * 0.05)
              else greatest(case when p_total < 20 then 0.5 else 2 end, p_total * 0.05) end
$$;

-- Las dudas de un conteo contra el anterior, con las reglas C de las compras (spec §2.3). No escribe nada.
-- {anterior, ceros, dudas: [{id, clase, producto_id, lugar_id, para, para_motivo, puesto, datos, huella}]}, en orden.
-- Sin bucles anidados ni JIT: las CTE no tienen estadísticas y el planificador a veces elegía cientos de recorridas completas (P2).
create function public._inv_dudas_calcular(p_local text, p_area text, p_fecha date)
returns jsonb language sql stable security definer set search_path = public, pg_temp set enable_nestloop = off set jit = off as $$
  with
  env as materialized (      -- el envío que habla por cada lugar y fecha: el vigente o, si no hay (importados), el último
    select distinct on (e.lugar_id, e.fecha_conteo) e.id, e.lugar_id, lg.area, e.fecha_conteo as f, e.origen = 'importado' as importado
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.tipo <> 'prueba' and e.fecha_conteo between p_fecha - 60 and p_fecha
       and (e.fecha_conteo < p_fecha or e.estado = 'vigente')
     order by e.lugar_id, e.fecha_conteo, e.estado = 'vigente' desc, e.recibido_en desc, e.id),
  ant as materialized (      -- el conteo anterior del área
    select max(f) as fa from env where area = p_area and f < p_fecha and f >= p_fecha - 21),
  hora as (                  -- hora ORIGINAL del conteo de cada lugar: el primer envío de la app, no una corrección
    select e.lugar_id, e.fecha_conteo as f, min(e.enviado_en) as h from ant join public.inv_conteo_envios e on e.fecha_conteo in (ant.fa, p_fecha)
     where e.location_id = p_local and e.tipo <> 'prueba' and e.origen = 'app' group by e.lugar_id, e.fecha_conteo),
  lin as materialized (      -- los números de cada fecha
    select l.producto_id, env.lugar_id, env.area, env.f, env.importado, l.cantidad as q from env join public.inv_conteo_lineas l on l.envio_id = env.id
    union all                -- lo que ese día se contó en el lugar y se cayó del envío porque después sacaron el producto de ahí
    (select distinct on (l.producto_id, e.lugar_id) l.producto_id, env.lugar_id, env.area, env.f, false, l.cantidad
       from ant join env on env.f = ant.fa and not env.importado
       join public.inv_conteo_envios e on e.lugar_id = env.lugar_id and e.fecha_conteo = env.f and e.estado = 'reemplazado' and e.tipo <> 'prueba' and e.origen = 'app'
       join public.inv_conteo_lineas l on l.envio_id = e.id
      where not exists (select 1 from public.inv_conteo_lineas x where x.envio_id = env.id and x.producto_id = l.producto_id)
        and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = env.id and x.producto_id = l.producto_id)
      order by l.producto_id, e.lugar_id, e.recibido_en desc, e.id)),
  tot as materialized (      -- total del producto por fecha, de todos sus lugares
    select producto_id, f, sum(q) as q, array_agg(lugar_id) as lugares, bool_or(importado) as importado from lin group by producto_id, f),
  suyo as (                  -- lugares de cada producto: hoy, y el día del conteo pasado (reordenar deja filas viejas: por eso se agrupa)
    select pl.producto_id, pl.lugar_id, bool_or(pl.activo and lg.baja_en is null) as hoy,
           bool_or(pl.en < (ant.fa + 2)::timestamp at time zone 'America/Costa_Rica' and (pl.baja_en is null or pl.baja_en >= ant.fa::timestamp at time zone 'America/Costa_Rica')) as antes
      from ant cross join public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id where pl.location_id = p_local group by pl.producto_id, pl.lugar_id),
  lug as materialized (      -- cada producto en cada lugar: la vez pasada (a) y hoy (b)
    select x.producto_id, x.lugar_id, x.area, max(x.q) filter (where x.f = ant.fa) as a, max(x.q) filter (where x.f = p_fecha) as b,
           bool_or(x.f = ant.fa and x.q is null) as no_a, bool_or(x.f = p_fecha and x.q is null) as no_b, max(ha.h) as ha, max(hb.h) as hb,
           coalesce(bool_or(suyo.hoy), false) as es_suyo, coalesce(bool_or(suyo.antes), false) as era_suyo
      from ant join (select producto_id, lugar_id, area, f, q from lin
                     union all select n.producto_id, env.lugar_id, env.area, env.f, null from env join public.inv_conteo_no_esta n on n.envio_id = env.id) x on x.f in (ant.fa, p_fecha)   -- «no está acá»
      left join suyo on suyo.producto_id = x.producto_id and suyo.lugar_id = x.lugar_id
      left join hora ha on ha.lugar_id = x.lugar_id and ha.f = ant.fa left join hora hb on hb.lugar_id = x.lugar_id and hb.f = p_fecha
     group by x.producto_id, x.lugar_id, x.area),
  pro as materialized (      -- cada producto con número la vez pasada; hoy puede no tener
    select p.id, p.nombre, p.unidad, p.costo_manual, ant.fa, a.q as habia, b.q as quedo, a.lugares || coalesce(b.lugares, '{}') as leidos,
           coalesce(max(lug.ha) filter (where lug.a is not null), ant.fa::timestamp at time zone 'America/Costa_Rica') as ha,
           coalesce(max(lug.hb) filter (where lug.b is not null), now()) as hb,
           bool_or(lug.b is not null and lug.area = p_area) as del_area,
           -- un importado sirve solo si trae número en todos los lugares donde el producto tiene número hoy
           not a.importado or coalesce(b.lugares, '{}') <@ a.lugares as sirve,
           -- un lugar que la vez pasada era suyo y quedó sin número no es un cero: el total de antes no se conoce
           not bool_or(lug.b is not null and lug.a is null and not lug.no_a and lug.era_suyo) as anterior_entero
      from ant join tot a on a.f = ant.fa join public.inv_productos p on p.id = a.producto_id and p.location_id = p_local
      left join tot b on b.producto_id = a.producto_id and b.f = p_fecha join lug on lug.producto_id = a.producto_id
     where p.activo and coalesce(p.inventariable, true)
     group by p.id, p.nombre, p.unidad, p.costo_manual, ant.fa, a.q, b.q, a.lugares, b.lugares, a.importado),
  fot as materialized (      -- fotos de la Bandeja: la hora de la foto es un tope (llegó a esa hora o antes)
    select d.created_at, (d.raw_json->>'total')::numeric as total, right(regexp_replace(coalesce(d.raw_json->>'numero_documento', ''), '\D', '', 'g'), 6) as numero
      from ant join public.documents d on d.created_at >= ant.fa - 24 where d.raw_json->>'total' ~ '^[0-9]+(\.[0-9]+)?$'),
  mov as materialized (select m.producto_id, m.cantidad, m.fecha, m.recibido_en, m.fe_comprobante_id
      from ant join public.inv_movimientos m on m.location_id = p_local and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha between ant.fa - 21 and p_fecha
     where m.producto_id in (select id from pro)),
  fac as materialized (      -- C1: cuándo llegó cada factura, y cómo se supo. La foto se busca por el número o por el total (₡2 de diferencia, por grupos de 2)
    select c.id, coalesce(min(k.created_at), c.fecha_emision) as llego, case when min(k.created_at) is not null then 'foto' else 'sin_confirmar' end as como
      from (select distinct fe_comprobante_id as id from mov) m join public.fe_comprobantes c on c.id = m.id
      cross join lateral (values ('n' || right(c.consecutivo, 6)), ('t' || floor(c.total_comprobante / 2) - 1), ('t' || floor(c.total_comprobante / 2)), ('t' || floor(c.total_comprobante / 2) + 1)) b(llave)
      left join (select created_at, null::numeric as total, 'n' || numero as llave from fot union all select created_at, total, 't' || floor(total / 2) from fot) k
        on k.llave = b.llave and (k.total is null or abs(k.total - c.total_comprobante) <= 2)
       and k.created_at between c.fecha_emision - interval '3 days' and c.fecha_emision + interval '9 days'
     group by c.id, c.fecha_emision),
  com as (select mov.producto_id, mov.cantidad, x.llego, x.como, (x.llego at time zone 'America/Costa_Rica')::date as dia
      from mov left join fac on fac.id = mov.fe_comprobante_id
      cross join lateral (select coalesce(mov.recibido_en, fac.llego, (mov.fecha + time '12:00') at time zone 'America/Costa_Rica') as llego,
                                 case when mov.recibido_en is not null then 'recibido' else coalesce(fac.como, 'sin_confirmar') end as como) x),
  ent as (                   -- lo comprado de cada producto, en una pasada
    select pro.id,
           coalesce(sum(com.cantidad) filter (where com.llego > pro.ha and com.llego <= pro.hb and not (com.como = 'sin_confirmar' and com.dia = p_fecha)), 0) as entro,
           -- C3 y C4: del mismo día del conteo, sin hora cierta o con foto posterior. No suma; si alcanza para explicarlo, no se pregunta
           coalesce(sum(com.cantidad) filter (where com.dia = p_fecha and (com.como = 'sin_confirmar' or com.como = 'foto' and com.llego > pro.hb)), 0) as mismo_dia,
           -- C2: la última compra de antes del conteo pasado se cita, no se suma. Solo si no se sabe cuándo llegó: con hora cierta, o con una foto de antes
           -- de ese conteo, ya estaba, y «¿Llegó después?» sería una pregunta que el dato contesta
           (array_agg(jsonb_build_object('cantidad', trim_scale(com.cantidad), 'fecha', com.dia, 'como', com.como) order by com.llego desc)
              filter (where com.llego <= pro.ha and com.como = 'sin_confirmar'))[1] as antes
      from pro left join com on com.producto_id = pro.id group by pro.id),
  cta as materialized (
    select pro.*, ent.entro, ent.mismo_dia, ent.antes, public._inv_margen_medida(pro.unidad, pro.habia + ent.entro, cardinality(pro.leidos)) as margen
      from pro join ent on ent.id = pro.id),
  falta as materialized (    -- tenía cantidad y hoy no tiene respuesta. Si lo sacaron de ese lugar y la cantidad apareció en otro, solo cambió de lugar
    select lug.producto_id, lug.lugar_id, lug.area, lug.a, lug.es_suyo from lug join cta on cta.id = lug.producto_id
     where lug.a > 0 and lug.b is null and not lug.no_b and (lug.es_suyo or coalesce(cta.quedo, 0) <= cta.habia - lug.a + cta.margen)),
  cand as materialized (
    select 'lugar_sin_numero' as clase, cta.id, falta.lugar_id, null::text as motivo, falta.a as dif,
           jsonb_build_object('habia', trim_scale(falta.a), 'en_lugar', falta.es_suyo) as datos
      from falta join cta on cta.id = falta.producto_id where falta.area = p_area and cta.sirve
    union all
    select k.clase, cta.id, null, case when dos.id is not null then 'dos_areas'
             when k.clase = 'subio' and cta.quedo <= cta.habia + cta.entro + cta.mismo_dia + cta.margen then 'mismo_dia'
             when k.clase = 'subio' and not exists (select 1 from public.inv_movimientos m where m.producto_id = cta.id and m.tipo = 'compra'
                    and m.estado = 'vigente' and m.fecha <= p_fecha) then 'nunca_comprado' end,
           abs(cta.quedo - cta.habia - cta.entro),
           jsonb_build_object('habia', trim_scale(cta.habia), 'entro', trim_scale(cta.entro), 'quedo', trim_scale(cta.quedo), 'compra_antes', cta.antes,
             'lugares', (select jsonb_agg(jsonb_build_object('id', lug.lugar_id, 'nombre', lg.nombre, 'cantidad', trim_scale(lug.b))   -- cómo se reparte y dónde recontar:
                                  order by abs(lug.b - coalesce(lug.a, 0)) desc, lug.b desc, lug.lugar_id)                             -- primero donde más cambió
                           from lug join public.inv_lugares lg on lg.id = lug.lugar_id where lug.producto_id = cta.id and lug.b is not null),
             'serie', (select jsonb_agg(jsonb_build_array(s.f, trim_scale(s.q)) order by s.f) from (
                         select t.f, t.q from tot t join tot h on h.producto_id = cta.id and h.f = p_fecha
                          where t.producto_id = cta.id and t.f < p_fecha and (t.f = cta.fa or not t.importado or h.lugares <@ t.lugares) order by t.f desc limit 3) s))
      from cta left join public._inv_compartidos(p_local) dos(id) on dos.id = cta.id
      cross join lateral (select case when cta.quedo > cta.habia + cta.entro + cta.margen then 'subio'
                                      when cta.entro = 0 and cta.quedo <= cta.habia / 3 and cta.quedo > 0 then 'bajo' end as clase) k
     where k.clase is not null and cta.sirve and cta.anterior_entero and not exists (select 1 from falta where falta.producto_id = cta.id)
       and case when dos.id is not null then p_area = 'barra' else cta.del_area end),   -- la de dos áreas sale una sola vez
  fila as (
    select cand.*, md5(concat_ws('|', p_local, p_area, p_fecha, cand.id, cand.lugar_id, cand.clase))::uuid as duda,
           row_number() over (order by cand.clase = 'lugar_sin_numero' desc, cand.dif * co.costo desc nulls last, cta.nombre, cand.id, cand.lugar_id) as puesto
      from cand join cta on cta.id = cand.id
      cross join lateral (select coalesce(
        (select sum(m.cantidad * m.costo_crc) / nullif(sum(m.cantidad), 0) from public.inv_movimientos m
          where m.producto_id = cand.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > p_fecha - 90 and m.fecha <= p_fecha),
        (select m.costo_crc from public.inv_movimientos m where m.producto_id = cand.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= p_fecha
          order by m.fecha desc, m.creado_en desc, m.id desc limit 1), cta.costo_manual) as costo) co)
  select jsonb_build_object('anterior', (select fa from ant),
    'ceros', (select count(distinct lug.producto_id) from lug join public.inv_productos p on p.id = lug.producto_id and p.activo and coalesce(p.inventariable, true)
               where lug.area = p_area and lug.a = 0 and lug.b is null and not lug.no_b and lug.es_suyo),
    'dudas', coalesce((select jsonb_agg(jsonb_build_object('id', duda, 'clase', clase, 'producto_id', id, 'lugar_id', lugar_id, 'puesto', puesto,
        'para', case when motivo is null then 'jefe' else 'gerencia' end, 'para_motivo', motivo, 'datos', datos,
        'huella', md5(concat_ws('|', (select fa from ant), datos->>'habia', datos->>'entro', datos->>'quedo'))) order by puesto) from fila), '[]'::jsonb))
$$;

-- Guarda lo calculado: lo nuevo entra, lo igual conserva su respuesta, lo que cambió de número se vuelve a preguntar (la respuesta vieja
-- queda en la historia) y lo que ya no sale queda resuelto, si al jefe le llegó a salir; si no, se va. Repetirlo no duplica nada.
create function public._inv_dudas_guardar(p_local text, p_area text, p_fecha date, v jsonb)
returns void language plpgsql volatile security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'dudas314', p_local, p_area, p_fecha), 0));   -- dos tablets a la vez: de a una
  insert into public.inv_conteo_dudas as d (id, location_id, area, fecha_a, fecha_b, producto_id, lugar_id, clase, para, para_motivo, puesto, datos, huella)
  select (x->>'id')::uuid, p_local, p_area, (v->>'anterior')::date, p_fecha, (x->>'producto_id')::uuid, (x->>'lugar_id')::uuid, x->>'clase',
         x->>'para', x->>'para_motivo', (x->>'puesto')::int, x->'datos', x->>'huella'
    from jsonb_array_elements(v->'dudas') x
   order by (x->>'lugar_id')::uuid nulls last                   -- cada fila toma su lugar (FK): en el MISMO orden que el cierre (307, por id), o se traban
  on conflict (id) do update set
    fecha_a = excluded.fecha_a, para = excluded.para, para_motivo = excluded.para_motivo, puesto = excluded.puesto, datos = excluded.datos, huella = excluded.huella,
    estado = case when d.huella = excluded.huella and d.causa is not null then 'contestada' else 'abierta' end,
    historia = case when d.huella <> excluded.huella and d.causa is not null then d.historia || public._inv_duda_respuesta(d) else d.historia end,
    causa = case when d.huella = excluded.huella then d.causa end, cantidad = case when d.huella = excluded.huella then d.cantidad end,
    otro_producto_id = case when d.huella = excluded.huella then d.otro_producto_id end,
    contesto_empleado = case when d.huella = excluded.huella then d.contesto_empleado end,
    contesto_aparato = case when d.huella = excluded.huella then d.contesto_aparato end,
    contestada_en = case when d.huella = excluded.huella then d.contestada_en end,
    resuelta_como = null, resuelta_en = null, resuelta_datos = null
   where d.huella <> excluded.huella or d.estado in ('resuelta', 'anulada') or d.puesto <> excluded.puesto or d.para <> excluded.para or d.datos <> excluded.datos;
  delete from public.inv_conteo_dudas d where d.location_id = p_local and d.area = p_area and d.fecha_b = p_fecha and d.vista_en is null and d.historia = '[]' and d.causa is null
     and not exists (select 1 from jsonb_array_elements(v->'dudas') x where (x->>'id')::uuid = d.id);
  update public.inv_conteo_dudas d set resuelta_en = now(), resuelta_datos = jsonb_build_object('quedo', trim_scale(a.q)),
         estado = case when a.sigue then 'resuelta' else 'anulada' end,
         resuelta_como = case when not a.sigue then 'producto_de_baja' when d.clase = 'lugar_sin_numero' or a.q is distinct from (d.datos->>'quedo')::numeric then 'reconteo'
                              when exists (select 1 from public.inv_movimientos m where m.producto_id = d.producto_id and m.location_id = p_local and m.tipo = 'compra'
                                              and m.estado = 'vigente' and m.fecha between d.fecha_a and d.fecha_b and m.creado_en > d.creada_en) then 'compra' else 'otro_dato' end
    from (select d2.id, p.activo and coalesce(p.inventariable, true) as sigue,
                 (select sum(l.cantidad) from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id
                   where e.location_id = p_local and e.fecha_conteo = p_fecha and e.estado = 'vigente' and e.tipo <> 'prueba' and l.producto_id = d2.producto_id
                     and (d2.lugar_id is null or e.lugar_id = d2.lugar_id)) as q
            from public.inv_conteo_dudas d2 join public.inv_productos p on p.id = d2.producto_id
           where d2.location_id = p_local and d2.area = p_area and d2.fecha_b = p_fecha and d2.estado in ('abierta', 'contestada')
             and not exists (select 1 from jsonb_array_elements(v->'dudas') x where (x->>'id')::uuid = d2.id)) a
   where d.id = a.id;
end $$;

-- Una respuesta que deja de valer, para la historia (con los números que se le habían preguntado).
create function public._inv_duda_respuesta(d public.inv_conteo_dudas)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_strip_nulls(jsonb_build_object('causa', d.causa, 'cantidad', d.cantidad, 'otro_producto_id', d.otro_producto_id, 'empleado', d.contesto_empleado,
    'aparato', d.contesto_aparato, 'en', d.contestada_en, 'habia', d.datos->'habia', 'quedo', d.datos->'quedo'))
$$;

-- El jefe vigente del área que está usando este aparato.
create function public._inv_dudas_jefe(p_credencial text, p_area text, p_empleado uuid)
returns public.inv_dispositivos language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_cierre_aparato(p_credencial, p_area);
begin
  if not exists (select 1 from public._inv_cierre_jefes(d.location_id, p_area) j where j.id = p_empleado) then
    raise exception 'solo el jefe de % ve los avisos del conteo', case p_area when 'barra' then 'Barra' else 'Cocina' end using errcode = '42501';
  end if;
  return d;
end $$;

-- ── 3. Aparato ──
-- Hasta 5 por área, en orden, en cantidades. Lista blanca: ni costo, ni proveedor, ni cuántas más hay. p_fecha null = el conteo actual.
create function public.inv_aparato_dudas(p_credencial text, p_area text, p_empleado uuid, p_fecha date default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos; v_local text; v_fecha date; v jsonb; v_ids uuid[];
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
  v_ids := array(select q.id from public.inv_conteo_dudas q where q.location_id = d.location_id and q.area = p_area and q.fecha_b = v_fecha
                    and q.para = 'jefe' and q.estado in ('abierta', 'contestada') order by q.puesto, q.id limit 5);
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

-- El jefe contesta: es una NOTA. p_huella: lo que tenía en pantalla. Si mientras tanto se recontó, se resolvió o pasó a gerencia, la respuesta va a
-- la historia y no se aplica (gerencia la lee en `previa`).
-- Repetida igual, «repetida». Distinta, queda la nueva y la vieja en la historia. Vale también después del cierre (la que salió sin señal).
create function public.inv_aparato_duda_responder(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_huella text, p_causa text,
                                                  p_cantidad numeric default null, p_otro_producto uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos := public._inv_dudas_jefe(p_credencial, p_area, p_empleado); q public.inv_conteo_dudas; n public.inv_conteo_dudas;
begin
  select * into q from public.inv_conteo_dudas where id = p_id for update;
  if not found or q.location_id <> d.location_id or q.area <> p_area or q.para <> 'jefe' and q.vista_en is null then   -- la que le salió y después pasó a gerencia, sí
    raise exception 'esa pregunta no es de este local y área' using errcode = '22023';
  end if;
  if p_causa is null or not p_causa = any (case q.clase when 'subio' then array['llego', 'antes_mal', 'otro_producto', 'otra_unidad', 'no_se']
         when 'bajo' then array['se_uso', 'se_rompio', 'antes_mal', 'otro_producto', 'otra_unidad', 'no_se'] else array['no_esta', 'antes_mal', 'otro_producto', 'no_se'] end) then
    raise exception 'esa respuesta no va con esta pregunta' using errcode = '22023';
  end if;
  if (p_causa = 'se_rompio') <> (p_cantidad is not null) or p_cantidad <= 0 or p_cantidad >= 1000000 then
    raise exception 'poné cuánto se rompió o se tiró' using errcode = '22023';
  end if;
  if (p_causa = 'otro_producto') <> (p_otro_producto is not null) or p_otro_producto = q.producto_id
     or p_otro_producto is not null and not exists (select 1 from public.inv_productos p where p.id = p_otro_producto and p.location_id = d.location_id and p.activo
          and (public._inv_area_admite(p_area, p.area) or exists (select 1 from public._inv_productos_del_area(d.location_id, p_area) a where a.id = p.id))) then
    raise exception 'elegí otro producto de tu área' using errcode = '22023';
  end if;
  n := q;
  n.causa := p_causa; n.cantidad := trim_scale(p_cantidad); n.otro_producto_id := p_otro_producto;
  n.contesto_empleado := p_empleado; n.contesto_aparato := d.id; n.contestada_en := now();
  if q.para <> 'jefe' or q.estado not in ('abierta', 'contestada') or q.huella is distinct from p_huella then   -- contestó sobre algo que ya cambió
    if p_huella ~ '^[0-9a-f]{32}$' and jsonb_array_length(q.historia) < 50 and not exists (select 1 from jsonb_array_elements(q.historia) h where h->>'huella' = p_huella and h->>'causa' = p_causa) then
      update public.inv_conteo_dudas set historia = historia || ((public._inv_duda_respuesta(n) - 'habia' - 'quedo') || jsonb_build_object('huella', p_huella, 'tarde', true)) where id = p_id;
    end if;
    return jsonb_build_object('ok', false, 'motivo', 'cambio');
  end if;
  if q.causa = p_causa and q.cantidad is not distinct from p_cantidad and q.otro_producto_id is not distinct from p_otro_producto then
    return jsonb_build_object('ok', true, 'repetida', true);
  end if;
  update public.inv_conteo_dudas set estado = 'contestada', causa = n.causa, cantidad = n.cantidad, otro_producto_id = n.otro_producto_id,
         contesto_empleado = n.contesto_empleado, contesto_aparato = n.contesto_aparato, contestada_en = n.contestada_en,
         historia = case when q.causa is null then historia else historia || public._inv_duda_respuesta(q) end
   where id = p_id;
  return jsonb_build_object('ok', true, 'repetida', false);
end $$;

-- ── 4. Gerencia: leer (dueño, contador, manager de ese local). No escribe ──
-- Lo guardado y, si el jefe no abrió «Cerrar conteo» (o el área no tiene jefe), lo que saldría hoy. En orden, sin colones (van en el PR 2).
create function public.inv_conteo_dudas(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb;
begin
  if public._inv_conteo_gerencia(p_local) is not true then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  if not exists (select 1 from public.inv_conteo_areas a where a.location_id = p_local and a.area = p_area and a.activo and p_fecha >= a.cierre_desde and p_fecha >= a.arranque) then
    return jsonb_build_object('aplica', false, 'dudas', '[]'::jsonb);
  end if;
  v := public._inv_dudas_calcular(p_local, p_area, p_fecha);
  return jsonb_build_object('aplica', true, 'anterior', v->'anterior', 'dudas', coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'clase', q.clase, 'nombre', p.nombre, 'unidad', p.unidad, 'lugar', lg.nombre, 'fecha_a', q.fecha_a,
             'para', q.para, 'para_motivo', q.para_motivo, 'habia', q.datos->'habia', 'entro', q.datos->'entro', 'quedo', q.datos->'quedo',
             'serie', q.datos->'serie', 'compra_antes', q.datos->'compra_antes', 'vista', q.vista_en is not null,
             'estado', case when q.estado = 'abierta' and exists (select 1 from public.inv_conteo_cierres c where c.location_id = p_local and c.area = p_area and c.fecha_conteo > p_fecha)
                            then 'sin_respuesta' else q.estado end,
             'causa', q.causa, 'cantidad', q.cantidad, 'otro_producto', o.nombre, 'contesto', (select e.full_name from public.employees e where e.id = q.contesto_empleado),
             'contestada_en', q.contestada_en, 'resuelta_como', q.resuelta_como, 'ahora', q.resuelta_datos->'quedo', 'antes_dijo', jsonb_array_length(q.historia),
             'previa', case when q.causa is null then (select jsonb_build_object('causa', h->'causa', 'cantidad', h->'cantidad', 'en', h->'en',   -- contestó y después cambió: no se pierde
                 'otro_producto', (select x.nombre from public.inv_productos x where x.id = (h->>'otro_producto_id')::uuid),
                 'contesto', (select e.full_name from public.employees e where e.id = (h->>'empleado')::uuid)) from (select q.historia->-1) u(h) where h is not null) end)
           order by q.estado in ('resuelta', 'anulada'), q.puesto, q.id)
      from (select s.id, s.clase, s.producto_id, s.lugar_id, s.fecha_a, s.para, s.para_motivo, s.puesto, s.datos, s.estado, s.causa, s.cantidad, s.otro_producto_id,
                   s.contesto_empleado, s.contestada_en, s.resuelta_como, s.resuelta_datos, s.vista_en, s.historia
              from public.inv_conteo_dudas s where s.location_id = p_local and s.area = p_area and s.fecha_b = p_fecha
            union all
            select (x->>'id')::uuid, x->>'clase', (x->>'producto_id')::uuid, (x->>'lugar_id')::uuid, (v->>'anterior')::date, x->>'para', x->>'para_motivo', (x->>'puesto')::int,
                   x->'datos', 'abierta', null, null, null, null, null, null, null, null, '[]'::jsonb
              from jsonb_array_elements(v->'dudas') x where not exists (select 1 from public.inv_conteo_dudas s where s.id = (x->>'id')::uuid)) q
      join public.inv_productos p on p.id = q.producto_id left join public.inv_lugares lg on lg.id = q.lugar_id
      left join public.inv_productos o on o.id = q.otro_producto_id), '[]'::jsonb));
end $$;

-- ── 5. Permisos de ejecución ──
do $acl314$
declare f text;
begin
  foreach f in array array['_inv_margen_medida(text,numeric,bigint)', '_inv_dudas_calcular(text,text,date)', '_inv_dudas_guardar(text,text,date,jsonb)',
      '_inv_duda_respuesta(public.inv_conteo_dudas)', '_inv_dudas_jefe(text,text,uuid)', 'inv_aparato_dudas(text,text,uuid,date)',
      'inv_aparato_duda_responder(text,text,uuid,uuid,text,text,numeric,uuid)', 'inv_conteo_dudas(text,text,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $acl314$;
-- del aparato, sin sesión: la credencial es la llave (como la 244 y la 307)
grant execute on function public.inv_aparato_dudas(text, text, uuid, date) to anon, authenticated;
grant execute on function public.inv_aparato_duda_responder(text, text, uuid, uuid, text, text, numeric, uuid) to anon, authenticated;
grant execute on function public.inv_conteo_dudas(text, text, date) to authenticated;

commit;
