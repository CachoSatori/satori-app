-- ╔═══════════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 326 · Recetario PR 12 — cortesías y comida del personal: un costo aparte                            ║
-- ╚═══════════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (tabla nueva, amplía lo que lee y escribe la tablet, lee costos). Va DESPUÉS de la 322.
-- Spec: docs/specs/SPEC-recetario-consumo-por-producto.md §2.10, §3.2 (N9), §3.3 (9 y 13), RC-14 y §5 fila 12. D-RC-7 y D-RC-9.
--
--   inv_consumo_fuera_venta (N9)  una cortesía o una comida del personal, o el «fue esto» de una cortesía genérica del PoS. Sin plata.
--     Se anula, no se borra ni se cambia (candado). Se guarda quién la anotó, nunca quién comió.
--   _inv_fuera_venta(local, A, B)  interna. LA ÚNICA lista de lo que salió sin cobrarse en [A, B): junta el PoS y la app sin repetir.
--   _inv_fichas_costo(local, fichas, días)  interna. Lo que cuesta una porción de cada ficha ese día (la cuenta de la 309, por ficha y día).
--   inv_fuera_venta_jefe · _anotar · _anular · _comida_nueva  la tablet (con jefe vigente del área) o gerencia con su sesión. Sin plata.
--   inv_fuera_venta_costo(local, A, B)  gerencia. Los tres renglones, lo que no tiene costo, lo que no dice qué fue y los días sin anotar.
--   Edita las tres de la 322 (guarda md5): lo anotado suma a «debió gastarse» en cantidad, y sale el costo del área sin ello.
--
-- Cómo se cuenta una sola vez (RC-14):
--   · Una factura cerrada que no se cobró ENTERA (total 0, sin ningún medio de pago ni cuenta por cobrar) es cortesía: sus platos no son venta.
--     Una anulada (X) no cuenta; una pagada a medias, con descuento o a cuenta tiene total, y es venta. Se mira cada vez, no se guarda; pero
--     el puente no vuelve a traer una factura ya cargada: si se cobra después, acá sigue como cortesía. Personas y códigos que no gastan siguen afuera.
--   · Un código de cortesía (familia 17) ligado a su ficha cuenta solo, DESDE la fecha del vínculo: antes no toma costo. Las ventas y la cobertura
--     no lo miran. Si alguien ya había dicho qué fue esa línea, vale eso; una línea ligada no se puede además detallar a mano.
--   · El PoS en ₡0 con un plato ligado cuenta por el PoS. Con el código genérico (familia 17) sin ligar no cuenta: es «sin detalle», hasta que alguien
--     dice qué fue. Ese detalle queda atado a la factura y al código (la ingesta borra y vuelve a poner las líneas: su id no sirve), una sola
--     vez (índice único), y cuenta por las unidades que el PoS tenga HOY: si la factura se anula, deja de contar.
--   · Lo de la app es lo que no pasó por una cuenta. Si el PoS ya marcó la misma ficha ese día, sale «posible repetido»: avisa, no anula.
--   · Decide el MOTIVO, no el área (caso 33): lo del personal es «personal», aunque sea un trago.
--   · Dos aparatos que anotan lo mismo del mismo turno: también «posible repetido» (al mismo aparato, la pantalla ya le preguntó).
-- Costo: cantidad × lo que cuesta la ficha ESE día. Incompleta: lo que sabe, «al menos». Sin saber qué fue: sin costo, nunca un promedio.
-- UNA regla para toda la plata que agrega la 326, `_inv_monto(suma, falta)`: si algo no se sabe, el monto va con `al_menos`; y si lo que se sabe suma
-- cero, va null (RC-5). Lo que no se sabe: una ficha incompleta o sin publicar, una cortesía sin detalle, un producto que cambió de unidad o sin costo,
-- y un día con venta en que Cocina no anotó la comida del personal ni dijo que no hubo. Con algo sin saber, «de más» tampoco es firme (`parcial`).
-- Costo del área = lo gastado − lo que se fue aparte de los MISMOS productos que suma ese total (la crema de un trago regalado sale de Cocina).
-- Día: el de Costa Rica; lo anotado antes de las 5 de la mañana es de la noche anterior. El jefe puede decir que algo es de anoche, o corregirlo después.
-- Fuera de acá: el P&L (PR 13) y con él el «ajuste» de un mes cerrado (hoy la app no cierra meses): acá solo se marca lo que llegó `tarde`.
-- No toca Caja ni cash_movements (I5), sagrados, inv_movimientos, conteos, ingesta ni inv_consumo_real. Sin pg_net ni cron.
-- Vuelta atrás: scripts/sql/326_rollback.sql. Pruebas, mutaciones y P2: scripts/sql/326_pruebas.py.

begin;

-- ── 0. Guarda ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda326$
declare v text;
begin
  select string_agg(f, ', ') into v from unnest(array['_inv_cierre_aparato(text,text)', '_inv_cierre_jefes(text,text)', '_inv_conteo_empleados(text)', '_inv_conteo_gerencia(text)',
      '_inv_productos_del_area(text,text)', '_inv_vinculos_rol(text)', '_inv_receta_pos_vigente(text,text,date)', '_inv_insumo_vinculos(text,uuid,date)', '_recetario_vigente(uuid,text,date)',
      '_recetario_plato_de_baja(uuid,text,date)', '_recetario_dudas(text,uuid[])', '_recetario_area_jefe(text)', '_inv_costos_a_fecha(text,date,uuid[])', '_inv_costo_base(numeric,numeric)',
      '_inv_teorico_nucleo(text,date,date)', 'inv_consumo_teorico(text,date,date)', 'inv_consumo_producto(text,text,date,date,uuid)', 'pos_categoria_efectiva(integer,text,text)']) f
   where to_regprocedure('public.' || f) is null;
  if v is not null then raise exception '326: falta lo de antes (244, 292, 298, 307, 309, 312 o 322): %. Se para sin tocar nada', v; end if;
  if to_regclass('public.inv_consumo_fuera_venta') is not null then
    raise exception '326: inv_consumo_fuera_venta ya existe: se para sin tocar nada';
  end if;
  select string_agg(f.n, ', ') into v
    from (values ('_inv_teorico_nucleo(text,date,date)', '338be4abb8716975dda2efb9f1198e27'), ('inv_consumo_teorico(text,date,date)', '2b77bbe33fc0faad626df351f17eebbe'),
                 ('inv_consumo_producto(text,text,date,date,uuid)', 'e960803fcf2b5cdc8b5be7e042e6360d')) f(n, huella)
    join pg_proc p on p.oid = to_regprocedure('public.' || f.n) where md5(p.prosrc) is distinct from f.huella;
  if v is not null then raise exception '326: el cuerpo vivo de % no es el de la 322: se para sin tocar nada', v; end if;
end $guarda326$;

-- ── 1. Tabla (N9) ──────────────────────────────────────────────────────────────────────────────────────────────────
create table public.inv_consumo_fuera_venta (
  id                  uuid        primary key,                 -- lo pone el aparato: un reintento o un doble toque es la misma fila
  location_id         text        not null references public.locations (id),
  area                text        not null check (area in ('barra', 'cocina')),      -- la del jefe que la anotó
  dia                 date        not null,
  turno               text        check (turno in ('mediodia', 'noche')),       -- null: gerencia lo anotó para otro día
  motivo              text        not null check (motivo in ('personal', 'cortesia', 'sin_comida')),       -- sin_comida: ese día no hubo comida del personal
  receta_id           uuid        references public.inv_recetas (id),
  producto_id         uuid        references public.inv_productos (id),
  cantidad            numeric     not null check (cantidad >= 0 and cantidad <= 100000 and (cantidad = 0) = (motivo = 'sin_comida')),
  unidad              text        not null,                    -- «porcion», o la de conteo del producto ese día (no se convierte sola)
  por_que             text        check (por_que in ('invitacion', 'error', 'degustacion', 'otro')),
  nota                text        check (nota = btrim(nota) and length(nota) between 1 and 80),
  pos_factura         text,                                    -- la cortesía genérica del PoS que detalla
  pos_codigo          text,
  anotada_en          timestamptz not null,                    -- reloj del aparato
  recibida_en         timestamptz not null default now(),
  momento             timestamptz not null,                    -- la hora que vale: la del servidor menos lo que esperó
  empleado_id         uuid        references public.employees (id),
  dispositivo_id      uuid        references public.inv_dispositivos (id),
  perfil_id           uuid        references public.profiles (id),
  anulada_en          timestamptz,
  anulada_empleado    uuid        references public.employees (id),
  anulada_dispositivo uuid        references public.inv_dispositivos (id),
  anulada_perfil      uuid        references public.profiles (id),
  constraint inv_cfv_que_ck check (num_nonnulls(receta_id, producto_id) = (motivo <> 'sin_comida')::int and (receta_id is null) = (unidad <> 'porcion') and (motivo <> 'sin_comida' or area = 'cocina')),
  constraint inv_cfv_pos_ck check ((pos_factura is null) = (pos_codigo is null) and (pos_factura is null or (motivo = 'cortesia' and receta_id is not null))),
  constraint inv_cfv_por_que_ck check ((por_que is not null) = (motivo = 'cortesia' and pos_factura is null) and (nota is not null) = (por_que is not distinct from 'otro')),
  constraint inv_cfv_quien_ck check (num_nonnulls(dispositivo_id, perfil_id) = 1 and (dispositivo_id is null) = (empleado_id is null)),
  constraint inv_cfv_anulada_ck check (num_nonnulls(anulada_dispositivo, anulada_perfil) = (anulada_en is not null)::int and (anulada_dispositivo is null) = (anulada_empleado is null))
);
create unique index inv_consumo_fuera_venta_pos_uq on public.inv_consumo_fuera_venta (location_id, pos_factura, pos_codigo) where pos_factura is not null and anulada_en is null;
create unique index inv_consumo_fuera_venta_sin_comida_uq on public.inv_consumo_fuera_venta (location_id, dia) where motivo = 'sin_comida' and anulada_en is null;
create index inv_consumo_fuera_venta_dia_idx on public.inv_consumo_fuera_venta (location_id, dia);
comment on table public.inv_consumo_fuera_venta is
  '326: cortesías y comida del personal anotadas en la app, o qué fue una cortesía genérica del PoS. Sin plata: el costo se calcula. Quién la anotó, nunca quién comió. No se edita ni se borra, se anula. Sin políticas ni grants: solo por funciones.';
alter table public.inv_consumo_fuera_venta enable row level security;
revoke all on table public.inv_consumo_fuera_venta from public, anon, authenticated;

create function public._inv_fuera_venta_candado()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op <> 'UPDATE' then
    raise exception 'lo anotado no se borra: se anula' using errcode = '42501';
  end if;
  if old.anulada_en is not null or new.anulada_en is null
     or (to_jsonb(new) - array['anulada_en', 'anulada_empleado', 'anulada_dispositivo', 'anulada_perfil'])
        is distinct from (to_jsonb(old) - array['anulada_en', 'anulada_empleado', 'anulada_dispositivo', 'anulada_perfil']) then
    raise exception 'lo anotado no se cambia: se anula una vez y se anota de nuevo' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger inv_consumo_fuera_venta_candado before update or delete on public.inv_consumo_fuera_venta for each row execute function public._inv_fuera_venta_candado();
create trigger inv_consumo_fuera_venta_vaciar before truncate on public.inv_consumo_fuera_venta for each statement execute function public._inv_fuera_venta_candado();

-- ── 2. Internas ────────────────────────────────────────────────────────────────────────────────────────────────────
-- El día al que va algo anotado a esta hora: hasta las 5 de la mañana sigue siendo la noche anterior (el conteo es a la apertura).
create function public._inv_fuera_venta_dia(p_momento timestamptz)
returns date language sql stable set search_path = public, pg_temp as $$
  select ((p_momento at time zone 'America/Costa_Rica') - interval '5 hours')::date
$$;
-- El turno, para decirlo en pantalla: la caja cierra el primero a las 4 de la tarde.
create function public._inv_fuera_venta_turno(p_momento timestamptz)
returns text language sql stable set search_path = public, pg_temp as $$
  select case when extract(hour from (p_momento at time zone 'America/Costa_Rica') - interval '5 hours') < 11 then 'mediodia' else 'noche' end
$$;

-- La regla de la plata (RC-5, RC-12). `p_falta`: algo de lo que tendría que sumar no se sabe.
create function public._inv_monto(p_suma numeric, p_falta boolean)
returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select jsonb_build_object('crc', case when not (coalesce(p_falta, true) and round(coalesce(p_suma, 0), 2) = 0) then round(p_suma, 2) end, 'al_menos', coalesce(p_falta, true) or p_suma is null)
$$;

-- ¿Una factura cerrada que no se cobró entera? La única definición. Sin total no se sabe: no lo es (sigue como venta).
create function public._pos_sin_cobrar(t public.pos_ndf_tickets)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(t.estado = 'C' and t.total_crc = 0 and coalesce(t.efectivo_crc, 0) = 0 and coalesce(t.tarjeta_crc, 0) = 0 and coalesce(t.electronico_crc, 0) = 0 and coalesce(t.deposito_crc, 0) = 0
     and coalesce(t.cheque_crc, 0) = 0 and coalesce(t.cxc_crc, 0) = 0 and coalesce(t.dolares_efectivo, 0) = 0 and coalesce(t.dolares_tarjeta, 0) = 0, false)
$$;

-- Lo que salió sin cobrarse en [A, B), cada cosa UNA vez. fuente: pos (₡0, o de una factura sin cobrar, con su ficha) · pos_sin_ficha (de un código sin decidir) ·
-- ligada (código de cortesía ligado a su ficha, desde su fecha) · sin_comida (ese día no hubo comida del personal; no suma nada) ·
-- generica (nadie dijo qué fue) · detalle (genérica, y dijeron qué fue) · app. `vale`: entra a las cuentas de cantidad.
create function public._inv_fuera_venta(p_local text, p_desde date, p_hasta date)
returns table (fuente text, id uuid, dia date, momento timestamptz, renglon text, receta_id uuid, producto_id uuid, cantidad numeric, unidad text, vale boolean, codigo text, factura text, nombre_pos text, sin_cobro boolean, area text)
language sql stable security definer set search_path = public, pg_temp set jit = off as $$
  with l as materialized (      -- por factura y código: una línea del PoS no tiene un id que dure (la ingesta las borra y las vuelve a poner)
    select tk.numero_factura as factura, btrim(ln.codigo_producto) as codigo, min(tk.fecha_registra) as momento, (min(tk.fecha_registra) at time zone 'America/Costa_Rica')::date as dia,
           bool_or(public._pos_sin_cobrar(tk)) as sin_cobro, max(ln.familia) as familia, coalesce(ln.familia = 17, false) as generica, max(ln.nombre) as nombre, sum(floor(coalesce(ln.cantidad, 0) + 0.5)) as uds
      from public.pos_ndf_tickets tk join public.pos_ndf_ticket_lines ln on ln.ticket_id = tk.id
     where tk.local = p_local and tk.estado = 'C'
       and tk.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica') and tk.fecha_registra < (p_hasta::timestamp at time zone 'America/Costa_Rica')
       and nullif(btrim(ln.codigo_producto), '') is not null
       and (ln.familia = 17 or ((floor(coalesce(ln.monto, 0) * 100 + 0.5) = 0 or public._pos_sin_cobrar(tk)) and (ln.familia is null or ln.familia not in (6, 20)) and not coalesce(ln.es_pax, false)))
     group by tk.numero_factura, btrim(ln.codigo_producto), coalesce(ln.familia = 17, false)),
  k as materialized (
    select q.codigo, q.dia, v.destino, v.receta_id, v.porciones, r.area,
           coalesce(v.vigente_desde, (v.creado_en at time zone 'America/Costa_Rica')::date) <= q.dia as desde_ya      -- para un código de cortesía, el primer vínculo NO vale para atrás
      from (select distinct l.codigo, l.dia from l) q
      left join lateral public._inv_receta_pos_vigente(p_local, q.codigo, q.dia) v on true left join public.inv_recetas r on r.id = v.receta_id)
  select case when k.receta_id is null then 'pos_sin_ficha' else 'pos' end, null::uuid, l.dia, l.momento,
         case when k.area = 'barra' or (k.area is null and public.pos_categoria_efectiva(coalesce(l.familia, pp.familia), pf.categoria, pa.categoria) = 'bebida') then 'cortesia_bebida' else 'cortesia_comida' end,
         k.receta_id, null::uuid, l.uds * coalesce(k.porciones, 1), 'porcion', k.receta_id is not null, l.codigo, l.factura, coalesce(pp.nombre, l.nombre, l.codigo), l.sin_cobro, null
    from l join k on k.codigo = l.codigo and k.dia = l.dia
    left join public.pos_productos pp on pp.local = p_local and pp.codigo = l.codigo
    left join public.pos_familias pf on pf.local = p_local and pf.familia = coalesce(l.familia, pp.familia)
    left join public.pos_producto_ajustes pa on pa.local = p_local and pa.codigo = l.codigo
   where not l.generica and k.destino is distinct from 'no_gasta' and l.uds > 0
  union all
  select z.fuente, d.id, l.dia, l.momento, case when r.id is not null then case when r.area = 'barra' then 'cortesia_bebida' else 'cortesia_comida' end end,
         r.id, null, l.uds * case when z.fuente = 'ligada' then k.porciones else 1 end, 'porcion', r.id is not null, l.codigo, l.factura, l.nombre, l.sin_cobro, d.area
    from l join k on k.codigo = l.codigo and k.dia = l.dia
    left join public.inv_consumo_fuera_venta d on d.location_id = p_local and d.pos_factura = l.factura and d.pos_codigo = l.codigo and d.anulada_en is null
    cross join lateral (select case when d.id is not null then 'detalle' when k.desde_ya and k.destino = 'receta' then 'ligada' when k.desde_ya and k.destino = 'no_gasta' then 'no_gasta' else 'generica' end as fuente) z
    left join public.inv_recetas r on r.id = case z.fuente when 'detalle' then d.receta_id when 'ligada' then k.receta_id end
   where l.generica and z.fuente <> 'no_gasta'
  union all
  select case when f.motivo = 'sin_comida' then 'sin_comida' else 'app' end, f.id, f.dia, f.momento,
         case when f.motivo in ('personal', 'sin_comida') then 'personal'
              when r.area = 'barra' or p.categoria in ('licores', 'cervezas', 'vinos', 'bebidas_sin_alcohol') or (p.categoria not in ('alimentos') and f.area = 'barra') then 'cortesia_bebida' else 'cortesia_comida' end,
         f.receta_id, f.producto_id, f.cantidad, f.unidad, (p.id is null or p.unidad = f.unidad) and f.motivo <> 'sin_comida', null, null, null, false, f.area      -- si el producto se cuenta hoy en otra unidad, no se inventa la conversión
    from public.inv_consumo_fuera_venta f left join public.inv_recetas r on r.id = f.receta_id left join public.inv_productos p on p.id = f.producto_id
   where f.location_id = p_local and f.anulada_en is null and f.pos_factura is null and f.dia >= p_desde and f.dia < p_hasta
$$;
comment on function public._inv_fuera_venta(text, date, date) is
  'Mig 326. Lo que salió sin cobrarse en [A, B), cada cosa una vez: el PoS en ₡0, la cortesía genérica (con o sin detalle) y lo anotado en la app. Interna: no mira permisos.';

-- Lo que cuesta UNA porción de cada ficha cada día: la cuenta de inv_receta_costos (309 + 312 + 321), sin abrir todas las fichas ni la venta de
-- 30 días por cada fecha. Una prueba exige que den lo mismo. `parcial`: lo que se sabe, si algo falta. null = no se sabe nada.
create function public._inv_fichas_costo(p_local text, p_fichas uuid[], p_dias date[])
returns table (receta_id uuid, dia date, costo numeric, completo boolean, faltan jsonb) language sql stable security definer set search_path = public, pg_temp set jit = off as $$
  with recursive q as (select distinct x.r, x.d from unnest(p_fichas, p_dias) x(r, d) where x.r is not null),
  exp (raiz, dia, receta_id, ver, tandas, camino, corte) as (
    select q.r, q.d, q.r, v.ver, 1::numeric, array[q.r], case when v.ver is null then 'sin_publicar' end
      from q cross join lateral (select public._recetario_vigente(q.r, p_local, q.d) as ver) v
    union all
    select e.raiz, e.dia, l.subreceta_id, s.ver, case when f.falta is null then e.tandas * l.cantidad * u.mult / (w.rinde_cantidad * ru.mult) end, e.camino || l.subreceta_id,
           case when l.subreceta_id = any (e.camino) then 'ciclo' when cardinality(e.camino) > 4 then 'muchos_niveles' else f.falta end
      from exp e join public.inv_receta_lineas l on l.version_id = e.ver and l.subreceta_id is not null
      cross join lateral public._recetario_unidad(l.unidad) u
      join public.inv_recetas r on r.id = l.subreceta_id
      cross join lateral (select public._recetario_vigente(l.subreceta_id, p_local, e.dia) as ver) s
      left join public.inv_receta_versiones w on w.id = s.ver
      left join lateral public._recetario_unidad(w.rinde_unidad) ru on true
      cross join lateral (select case when s.ver is null then 'sin_publicar' when w.rinde_cantidad * ru.mult is null then 'preparacion_sin_rinde'
                                      when ru.base <> u.base or ((r.tipo = 'plato' or l.unidad = 'porcion') and w.rinde_unidad <> 'porcion') then 'preparacion_otra_medida'
                                      when r.tipo = 'plato' and public._recetario_plato_de_baja(r.id, p_local, e.dia) then 'plato_de_baja' end as falta) f
     where e.corte is null and u.base is not null),
  usa as materialized (
    select e.raiz, e.dia, l.insumo_id, sum(e.tandas * l.cantidad * u.mult) as cantidad
      from exp e join public.inv_receta_lineas l on l.version_id = e.ver and l.insumo_id is not null cross join lateral public._recetario_unidad(l.unidad) u
     where e.corte is null and u.base is not null group by e.raiz, e.dia, l.insumo_id),
  vin as materialized (
    select x.insumo_id, x.dia, w.destino, w.producto_id, p.activo, p.unidad_base, p.contenido_base,
           public._inv_vinculo_factor(i.unidad_base, p.unidad_base, p.contenido_base, w.conversion, w.rendimiento, w.insumo_base, w.producto_base, w.producto_contenido) as da
      from (select distinct usa.insumo_id, usa.dia from usa) x join public.inv_receta_insumos i on i.id = x.insumo_id
      cross join lateral public._inv_insumo_vinculos(p_local, x.insumo_id, x.dia) w left join public.inv_productos p on p.id = w.producto_id),
  pc as materialized (
    select d.dia, c.* from (select vin.dia, array_agg(distinct vin.producto_id) as ps from vin where vin.producto_id is not null group by vin.dia) d
      cross join lateral public._inv_costos_a_fecha(p_local, d.dia, d.ps) c),
  ip as materialized (
    select vin.*, pc.referencia, coalesce(pc.comprado, 0) as comprado,
           vin.destino = 'producto' and (vin.unidad_base is null or vin.contenido_base is null or not vin.activo or vin.da is null or pc.referencia is null) as falta
      from vin left join pc on pc.producto_id = vin.producto_id and pc.dia = vin.dia),
  ic as materialized (
    select ip.insumo_id, ip.dia, case when bool_or(ip.destino = 'no_se_compra') then 0 when bool_or(ip.falta) then null
                  when sum(ip.comprado) > 0 then public._inv_costo_base(sum(ip.comprado * ip.referencia), sum(ip.comprado * ip.da)) else avg(public._inv_costo_base(ip.referencia, ip.da)) end as costo
      from ip group by ip.insumo_id, ip.dia),
  vn as materialized (select z.ver, z.receta_id, row_number() over (partition by z.receta_id order by z.ver) as n from (select distinct e.ver, e.receta_id from exp e where e.ver is not null and e.corte is null) z),
  quedo as materialized (      -- _recetario_dudas contesta una versión por ficha: por tandas
    select vn.ver, d.tipo from (select vn.n, array_agg(vn.ver) as vers from vn group by vn.n) g cross join lateral public._recetario_dudas(p_local, g.vers) d
      join vn on vn.n = g.n and vn.receta_id = d.receta_id where d.cierre is null
    union select vn.ver, 'nada_se_costea' from vn where not exists (select 1 from public.inv_receta_lineas l cross join lateral public._recetario_unidad(l.unidad) u where l.version_id = vn.ver and u.base is not null)),
  po as materialized (         -- cuántas porciones da una tanda (la regla de la 309)
    select q.r, q.d, case when w.rinde_unidad = 'porcion' then w.rinde_cantidad when w.rinde_unidad is null and r.tipo <> 'preparacion' then 1 end as porciones, e.ver
      from q join exp e on e.raiz = q.r and e.dia = q.d and cardinality(e.camino) = 1 join public.inv_recetas r on r.id = q.r left join public.inv_receta_versiones w on w.id = e.ver),
  falta as materialized (
    select e.raiz, e.dia, e.corte as tipo, r.nombre from exp e join public.inv_recetas r on r.id = e.receta_id where e.corte is not null
    union select po.r, po.d, 'sin_porciones', r.nombre from po join public.inv_recetas r on r.id = po.r where po.ver is not null and po.porciones is null
    union select e.raiz, e.dia, x.tipo, r.nombre from exp e join quedo x on x.ver = e.ver join public.inv_recetas r on r.id = e.receta_id where e.corte is null
    union select u.raiz, u.dia, case when ic.insumo_id is null then 'ingrediente_sin_producto' else 'ingrediente_sin_costo' end, i.nombre
            from usa u join public.inv_receta_insumos i on i.id = u.insumo_id left join ic on ic.insumo_id = u.insumo_id and ic.dia = u.dia where ic.costo is null)
  select po.r, po.d, z.parcial / po.porciones, not exists (select 1 from falta f where f.raiz = po.r and f.dia = po.d),
         coalesce((select jsonb_agg(jsonb_build_object('tipo', f.tipo, 'nombre', f.nombre) order by f.tipo, f.nombre) from falta f where f.raiz = po.r and f.dia = po.d), '[]'::jsonb)
    from po left join (select u.raiz, u.dia, sum(u.cantidad * ic.costo) as parcial from usa u left join ic on ic.insumo_id = u.insumo_id and ic.dia = u.dia group by u.raiz, u.dia) z on z.raiz = po.r and z.dia = po.d
$$;
comment on function public._inv_fichas_costo(text, uuid[], date[]) is
  'Mig 326. Costo de una porción de cada ficha cada día, con la regla de inv_receta_costos (309). Interna: devuelve plata y no mira permisos.';

-- ¿Dos anotaciones pueden ser la misma cosa? Lo mismo, del mismo turno y área, desde dos aparatos (o un aparato y gerencia). Avisa; no anula.
create function public._inv_fuera_venta_repetida(a public.inv_consumo_fuera_venta, b public.inv_consumo_fuera_venta)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select a.id <> b.id and a.anulada_en is null and b.anulada_en is null and a.pos_factura is null and b.pos_factura is null
     and (a.location_id, a.area, a.dia, a.motivo) = (b.location_id, b.area, b.dia, b.motivo) and (a.receta_id, a.producto_id) is not distinct from (b.receta_id, b.producto_id)
     and coalesce(a.turno = b.turno, true) and (a.dispositivo_id, a.perfil_id) is distinct from (b.dispositivo_id, b.perfil_id)
$$;

-- Quién anota: por aparato, el jefe vigente del área (D-RC-9); con sesión, gerencia de ese local.
create function public._inv_fuera_venta_quien(p_credencial text, p_area text, p_empleado uuid, p_local text)
returns table (location_id text, dispositivo_id uuid, perfil_id uuid, empleado_id uuid) language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare d public.inv_dispositivos;
begin
  if (p_area in ('barra', 'cocina')) is not true then raise exception 'área desconocida' using errcode = '22023'; end if;
  if p_credencial is null then
    if public._inv_conteo_gerencia(p_local) is not true then
      raise exception 'Solo el jefe del área, desde la tablet, y gerencia anotan cortesías y comida del personal' using errcode = '42501';
    end if;
    perform public._inv_vinculos_rol(p_local);        -- cuenta activa y locales estrictos (D-G28-3)
    return query select p_local, null::uuid, auth.uid(), null::uuid;
    return;
  end if;
  d := public._inv_cierre_aparato(p_credencial, p_area);
  if p_local is not null and p_local <> d.location_id then raise exception 'este aparato es de otro local' using errcode = '42501'; end if;
  if not exists (select 1 from public._inv_cierre_jefes(d.location_id, p_area) j where j.id = p_empleado) then
    raise exception 'Solo el jefe de % anota acá', case p_area when 'barra' then 'Barra' else 'Cocina' end using errcode = '42501';
  end if;
  return query select d.location_id, d.id, null::uuid, p_empleado;
end $$;

-- ── 3. Lo que ve quien anota (lista blanca: sin plata, sin proveedor, sin stock, sin salonero ni quién anotó) ──────
create function public.inv_fuera_venta_jefe(p_credencial text, p_area text, p_empleado uuid default null, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  j record; d public.inv_dispositivos; v_jefes jsonb := '[]'::jsonb; v_jefe uuid := p_empleado; v_hoy date := public._inv_fuera_venta_dia(now()); v_turno text := public._inv_fuera_venta_turno(now());
begin
  if p_credencial is not null then
    d := public._inv_cierre_aparato(p_credencial, p_area);
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.nombre, x.id), '[]'::jsonb) into v_jefes from public._inv_cierre_jefes(d.location_id, p_area) x;
    if v_jefe is null and jsonb_array_length(v_jefes) = 1 then v_jefe := (v_jefes->0->>'id')::uuid; end if;      -- un solo jefe: no se pregunta quién es
    if v_jefe is null or not exists (select 1 from jsonb_array_elements(v_jefes) x where (x->>'id')::uuid = v_jefe) then      -- las fichas son secreto: hasta saber quién es, solo los nombres
      return jsonb_build_object('area', p_area, 'hoy', v_hoy, 'turno', v_turno, 'ahora', now(), 'jefes', v_jefes, 'jefe', null);
    end if;
  end if;
  select * into j from public._inv_fuera_venta_quien(p_credencial, p_area, v_jefe, p_local);
  return (
    with rec as materialized (
      select r.id, r.nombre, r.tipo, lower(btrim(c.nombre)) = 'comida del personal' as del_dia
        from public.inv_recetas r left join public.inv_receta_categorias c on c.id = r.categoria_id
       where r.activa and public._recetario_area_jefe(r.area) = p_area and not public._recetario_plato_de_baja(r.id, j.location_id, v_hoy)),
    pv as materialized (select f.* from public._inv_fuera_venta(j.location_id, v_hoy - 14, v_hoy + 2) f where f.fuente not in ('app', 'sin_comida')),
    an as materialized (
      select f.*, coalesce(r.nombre, p.nombre) as nombre, f as fila from public.inv_consumo_fuera_venta f left join public.inv_recetas r on r.id = f.receta_id left join public.inv_productos p on p.id = f.producto_id
       where f.location_id = j.location_id and f.area = p_area and f.motivo <> 'sin_comida')
    select jsonb_build_object(
      'area', p_area, 'hoy', v_hoy, 'turno', v_turno, 'ahora', now(), 'jefes', v_jefes, 'jefe', j.empleado_id,
      -- «Una comida del día»: las de esa categoría, y cualquier preparación que ya se haya anotado como comida del personal
      'comidas', coalesce((select jsonb_agg(jsonb_build_object('id', rec.id, 'nombre', rec.nombre) order by lower(rec.nombre), rec.id) from rec
                            where rec.tipo = 'preparacion' and (rec.del_dia or exists (select 1 from an where an.receta_id = rec.id and an.motivo = 'personal'))), '[]'::jsonb),
      'platos', coalesce((select jsonb_agg(jsonb_build_object('id', rec.id, 'nombre', rec.nombre) order by lower(rec.nombre), rec.id) from rec where rec.tipo <> 'preparacion'), '[]'::jsonb),
      'productos', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre, 'unidad', x.unidad) order by lower(x.nombre), x.id) from public._inv_productos_del_area(j.location_id, p_area) x), '[]'::jsonb),
      -- lo último del personal, de un turno anterior a este: es lo que repite «Igual que ayer»
      'ultima', (select jsonb_build_object('dia', an.dia, 'turno', coalesce(an.turno, 'mediodia'), 'receta_id', an.receta_id, 'producto_id', an.producto_id, 'nombre', an.nombre, 'cantidad', trim_scale(an.cantidad), 'unidad', an.unidad)
                   from an left join public.inv_recetas r on r.id = an.receta_id left join public.inv_productos p on p.id = an.producto_id
                  where an.motivo = 'personal' and an.anulada_en is null and (an.dia, coalesce(an.turno, 'mediodia')) < (v_hoy, v_turno) and an.dia >= v_hoy - 14
                    and coalesce(r.activa, p.activo and p.unidad = an.unidad) order by an.dia desc, an.receta_id is null, an.cantidad desc, an.momento desc limit 1),
      'anotado', coalesce((select jsonb_agg(jsonb_build_object('id', an.id, 'motivo', an.motivo, 'receta_id', an.receta_id, 'producto_id', an.producto_id, 'nombre', an.nombre, 'cantidad', trim_scale(an.cantidad), 'unidad', an.unidad,
            'por_que', an.por_que, 'nota', an.nota, 'del_pos', an.pos_factura is not null, 'momento', an.momento, 'anulada', an.anulada_en is not null,
            'dia', case when an.pos_factura is null then an.dia else public._inv_fuera_venta_dia(an.momento) end, 'turno', coalesce(an.turno, public._inv_fuera_venta_turno(an.momento)),
            'repetida', an.anulada_en is null and exists (select 1 from an z where public._inv_fuera_venta_repetida(an.fila, z.fila))) order by an.dia desc, an.momento desc, an.id)
          from an where an.dia >= v_hoy - 1 or public._inv_fuera_venta_dia(an.momento) >= v_hoy - 1), '[]'::jsonb),
      -- lo que el PoS ya marcó hoy en ₡0 y es de esta área: a la vista y sin poder tocarlo, para que nadie lo anote de nuevo
      'pos', coalesce((select jsonb_agg(jsonb_build_object('nombre', coalesce(rec.nombre, pv.nombre_pos), 'receta_id', pv.receta_id, 'cantidad', trim_scale(pv.cantidad), 'momento', pv.momento) order by pv.momento desc, pv.codigo)
          from pv left join rec on rec.id = pv.receta_id where pv.fuente in ('pos', 'pos_sin_ficha', 'ligada') and pv.dia >= v_hoy and (pv.receta_id is null or rec.id is not null)
           and (pv.receta_id is not null or (pv.renglon = 'cortesia_bebida') = (p_area = 'barra'))), '[]'::jsonb),
      -- las genéricas de los últimos 14 días que nadie dijo qué fueron. `antes`: lo último que se contestó de ese mismo código
      'sin_detalle', coalesce((select jsonb_agg(jsonb_build_object('factura', pv.factura, 'codigo', pv.codigo, 'nombre', pv.nombre_pos, 'cantidad', trim_scale(pv.cantidad), 'dia', pv.dia, 'momento', pv.momento,
            'antes', (select an.receta_id from an join rec on rec.id = an.receta_id where an.pos_codigo = pv.codigo and an.anulada_en is null order by an.momento desc limit 1)) order by pv.momento desc, pv.factura, pv.codigo)
          from pv where pv.fuente = 'generica'), '[]'::jsonb),
      -- «Hoy no hubo comida»: lo dice Cocina, por el local entero. null = no lo dijo
      'sin_comida', (select f.id from public.inv_consumo_fuera_venta f where f.location_id = j.location_id and f.motivo = 'sin_comida' and f.anulada_en is null and f.dia = v_hoy)));
end $$;

-- ── 4. Anotar ──────────────────────────────────────────────────────────────────────────────────────────────────────
-- p_fila: {id, motivo, receta_id | producto_id, cantidad, unidad, por_que, nota, factura, codigo, anotada_en, reloj, dia (solo gerencia), anoche, corrige}
--   anoche: es del turno de la noche anterior. corrige: el id que esta reemplaza; lo anula en la misma operación (o entran las dos cosas, o ninguna).
create function public.inv_fuera_venta_anotar(p_credencial text, p_area text, p_empleado uuid, p_fila jsonb, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  j record; n public.inv_consumo_fuera_venta; q public.inv_consumo_fuera_venta; v_reloj timestamptz; v_linea record; v_hoy date := public._inv_fuera_venta_dia(now()); v_choque text; v_anoche boolean; v_corrige uuid;
begin
  select * into j from public._inv_fuera_venta_quien(p_credencial, p_area, p_empleado, p_local);
  begin
    n.id := (p_fila->>'id')::uuid; n.receta_id := (p_fila->>'receta_id')::uuid; n.producto_id := (p_fila->>'producto_id')::uuid; n.cantidad := (p_fila->>'cantidad')::numeric;
    n.anotada_en := (p_fila->>'anotada_en')::timestamptz; v_reloj := (p_fila->>'reloj')::timestamptz; n.dia := (p_fila->>'dia')::date;
    v_anoche := coalesce((p_fila->>'anoche')::boolean, false); v_corrige := (p_fila->>'corrige')::uuid;
    -- la del servidor menos lo que esperó en el aparato, medido con el MISMO reloj (302): un reloj mal puesto no corre el día
    n.momento := case when v_reloj is null then least(n.anotada_en, now()) else now() - greatest(v_reloj - n.anotada_en, interval '0') end;
  exception when others then
    raise exception 'envío ilegible (id, plato, cantidad o fecha)' using errcode = '22023';
  end;
  n.motivo := p_fila->>'motivo'; n.por_que := p_fila->>'por_que'; n.nota := nullif(btrim(p_fila->>'nota'), '');
  n.pos_factura := nullif(p_fila->>'factura', ''); n.pos_codigo := nullif(btrim(p_fila->>'codigo'), ''); n.unidad := case when n.receta_id is not null then 'porcion' else p_fila->>'unidad' end;
  if n.id is null or n.anotada_en is null or n.momento is null or not isfinite(n.anotada_en) or not isfinite(n.momento) or n.momento < now() - interval '62 days' then
    raise exception 'envío ilegible (id, plato, cantidad o fecha)' using errcode = '22023';
  end if;
  if n.motivo = 'sin_comida' then      -- un toque: ese día no hubo. Solo Cocina (o gerencia), y si nadie anotó la comida
    if p_area <> 'cocina' then raise exception 'que no hubo comida del personal lo dice Cocina' using errcode = '22023'; end if;
    if num_nonnulls(n.receta_id, n.producto_id, n.pos_factura, v_corrige) > 0 or v_anoche then raise exception 'envío ilegible (id, plato, cantidad o fecha)' using errcode = '22023'; end if;
    n.cantidad := 0; n.unidad := 'nada'; n.por_que := null; n.nota := null;
    if j.perfil_id is null or n.dia is null then n.dia := public._inv_fuera_venta_dia(n.momento); end if;
    if n.dia > v_hoy or n.dia < v_hoy - 62 then raise exception 'el día va de hace dos meses a hoy' using errcode = '22023'; end if;
    perform pg_advisory_xact_lock(hashtextextended('326:comida:' || j.location_id || ':' || n.dia, 0));
    select * into q from public.inv_consumo_fuera_venta f where f.id = n.id;
    if found then
      if (q.location_id, q.motivo, q.dia) is distinct from (j.location_id, n.motivo, n.dia) then raise exception 'ese id ya se usó para otra anotación' using errcode = '23505'; end if;
      return jsonb_build_object('ok', true, 'repetida', true, 'id', q.id);
    end if;
    if exists (select 1 from public.inv_consumo_fuera_venta f where f.location_id = j.location_id and f.area = 'cocina' and f.motivo = 'personal' and f.dia = n.dia and f.anulada_en is null) then
      raise exception 'ese día ya hay comida del personal anotada' using errcode = 'P0001';
    end if;
    select * into q from public.inv_consumo_fuera_venta f where f.location_id = j.location_id and f.motivo = 'sin_comida' and f.dia = n.dia and f.anulada_en is null;
    if found then return jsonb_build_object('ok', true, 'repetida', true, 'id', q.id); end if;
    insert into public.inv_consumo_fuera_venta (id, location_id, area, dia, motivo, cantidad, unidad, anotada_en, momento, empleado_id, dispositivo_id, perfil_id)
    values (n.id, j.location_id, p_area, n.dia, n.motivo, 0, n.unidad, n.anotada_en, n.momento, j.empleado_id, j.dispositivo_id, j.perfil_id);
    return jsonb_build_object('ok', true, 'repetida', false, 'id', n.id);
  end if;
  if (n.motivo in ('personal', 'cortesia')) is not true then raise exception 'decí si es comida del personal o una cortesía' using errcode = '22023'; end if;
  if num_nonnulls(n.receta_id, n.producto_id) <> 1 or (n.pos_factura is null) <> (n.pos_codigo is null) or (n.pos_factura is not null and (n.motivo <> 'cortesia' or n.receta_id is null)) then
    raise exception 'elegí un plato o un producto' using errcode = '22023';
  end if;
  if n.pos_factura is not null or n.motivo = 'personal' then n.por_que := null;
  elsif (n.por_que in ('invitacion', 'error', 'degustacion', 'otro')) is not true then raise exception 'decí por qué fue la cortesía' using errcode = '22023'; end if;
  if n.por_que is distinct from 'otro' then n.nota := null;
  elsif n.nota is null or length(n.nota) > 80 then raise exception 'contá en pocas palabras qué pasó (hasta 80 letras)' using errcode = '22023'; end if;
  if j.perfil_id is null or n.dia is null then n.dia := public._inv_fuera_venta_dia(n.momento); end if;      -- la tablet no elige el día: solo puede decir «anoche»
  if n.dia = public._inv_fuera_venta_dia(n.momento) then n.turno := public._inv_fuera_venta_turno(n.momento); end if;
  if v_anoche and n.pos_factura is null then n.dia := public._inv_fuera_venta_dia(n.momento) - 1; n.turno := 'noche'; end if;

  -- reintento o doble toque: antes de mirar catálogos, que pudieron cambiar mientras esperaba
  select * into q from public.inv_consumo_fuera_venta f where f.id = n.id;
  if not found then
    if n.pos_factura is not null then
      select f.* into v_linea from public._inv_fuera_venta(j.location_id, public._inv_fuera_venta_dia(n.momento) - 14, v_hoy + 2) f where f.factura = n.pos_factura and f.codigo = n.pos_codigo and f.fuente in ('generica', 'detalle', 'ligada');
      if not found then raise exception 'esa cortesía ya no está en el PoS, o es de hace más de 14 días' using errcode = 'P0001'; end if;
      if v_linea.fuente = 'ligada' then raise exception 'esa cortesía ya cuenta sola: su código está ligado a su ficha' using errcode = 'P0001'; end if;
      if v_linea.fuente = 'detalle' then raise exception 'alguien ya dijo qué fue esa cortesía' using errcode = 'P0001'; end if;
      n.dia := v_linea.dia; n.cantidad := v_linea.cantidad;
    end if;
    if (n.cantidad > 0 and n.cantidad <= case when n.unidad = 'g' then 100000 else 500 end) is not true then raise exception 'poné cuántas porciones fueron' using errcode = '22023'; end if;
    if n.dia > v_hoy or n.dia < v_hoy - 62 then raise exception 'el día va de hace dos meses a hoy' using errcode = '22023'; end if;
    if n.receta_id is not null and not exists (select 1 from public.inv_recetas r where r.id = n.receta_id and r.activa and public._recetario_area_jefe(r.area) = p_area and not public._recetario_plato_de_baja(r.id, j.location_id, v_hoy)) then
      raise exception 'esa ficha no es de %, o ya no se usa', case p_area when 'barra' then 'Barra' else 'Cocina' end using errcode = '22023';
    end if;
    if n.producto_id is not null and not exists (select 1 from public._inv_productos_del_area(j.location_id, p_area) x where x.id = n.producto_id and x.unidad = n.unidad) then
      raise exception 'ese producto ya no se cuenta en %, o cambió de unidad: abrí de nuevo la lista', case p_area when 'barra' then 'Barra' else 'Cocina' end using errcode = '22023';
    end if;
    if v_corrige is not null then      -- primero se anula la de antes, con su plazo y su área; si no se puede, no entra ninguna
      if (public.inv_fuera_venta_anular(p_credencial, p_area, p_empleado, v_corrige, p_local)->>'repetida')::boolean then raise exception 'esa anotación ya estaba anulada: anotala de nuevo si hace falta' using errcode = 'P0001'; end if;
    end if;
    if j.dispositivo_id is not null and (select count(*) from public.inv_consumo_fuera_venta f where f.dispositivo_id = j.dispositivo_id and f.recibida_en > now() - interval '1 day') >= 200 then
      raise exception 'esta tablet ya anotó 200 cosas hoy: avisale al encargado' using errcode = '54000';
    end if;
    if n.motivo = 'personal' and p_area = 'cocina' then      -- habían dicho que no hubo, y hubo: esa marca se anula sola
      perform pg_advisory_xact_lock(hashtextextended('326:comida:' || j.location_id || ':' || n.dia, 0));
      update public.inv_consumo_fuera_venta f set anulada_en = now(), anulada_empleado = j.empleado_id, anulada_dispositivo = j.dispositivo_id, anulada_perfil = j.perfil_id
       where f.location_id = j.location_id and f.motivo = 'sin_comida' and f.dia = n.dia and f.anulada_en is null;
    end if;
    begin
      insert into public.inv_consumo_fuera_venta (id, location_id, area, dia, turno, motivo, receta_id, producto_id, cantidad, unidad, por_que, nota, pos_factura, pos_codigo, anotada_en, momento, empleado_id, dispositivo_id, perfil_id)
      values (n.id, j.location_id, p_area, n.dia, n.turno, n.motivo, n.receta_id, n.producto_id, n.cantidad, n.unidad, n.por_que, n.nota, n.pos_factura, n.pos_codigo, n.anotada_en, n.momento, j.empleado_id, j.dispositivo_id, j.perfil_id);
      return jsonb_build_object('ok', true, 'repetida', false, 'id', n.id);
    exception when unique_violation then
      get stacked diagnostics v_choque = constraint_name;
      if v_choque = 'inv_consumo_fuera_venta_pos_uq' then raise exception 'alguien ya dijo qué fue esa cortesía' using errcode = 'P0001'; end if;
      select * into q from public.inv_consumo_fuera_venta f where f.id = n.id;       -- entró a la vez desde otro lado
    end;
  end if;
  if (q.location_id, q.area, q.motivo, q.receta_id, q.producto_id, q.por_que, q.nota, q.pos_factura, q.pos_codigo, q.empleado_id, q.perfil_id, q.anotada_en) is distinct from
     (j.location_id, p_area, n.motivo, n.receta_id, n.producto_id, n.por_que, n.nota, n.pos_factura, n.pos_codigo, j.empleado_id, j.perfil_id, n.anotada_en) or (q.pos_factura is null and (q.cantidad is distinct from n.cantidad or (j.perfil_id is null and q.dia is distinct from n.dia and v_anoche))) then
    raise exception 'ese id ya se usó para otra anotación' using errcode = '23505';
  end if;
  return jsonb_build_object('ok', true, 'repetida', true, 'id', q.id);
end $$;

-- El jefe, lo de su área y hasta el final del día siguiente a haberlo anotado; después, gerencia. La fila queda, con quién y cuándo.
create function public.inv_fuera_venta_anular(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; q public.inv_consumo_fuera_venta;
begin
  select * into j from public._inv_fuera_venta_quien(p_credencial, p_area, p_empleado, p_local);
  select * into q from public.inv_consumo_fuera_venta f where f.id = p_id and f.location_id = j.location_id and f.area = p_area for update;
  if not found then raise exception 'esa anotación no es de este local y área' using errcode = '22023'; end if;
  if q.anulada_en is not null then return jsonb_build_object('ok', true, 'repetida', true); end if;
  if j.perfil_id is null and public._inv_fuera_venta_dia(now()) - public._inv_fuera_venta_dia(q.momento) > 1 then
    raise exception 'ya no se anula desde acá. Avisale al encargado' using errcode = 'P0001';
  end if;
  update public.inv_consumo_fuera_venta set anulada_en = now(), anulada_empleado = j.empleado_id, anulada_dispositivo = j.dispositivo_id, anulada_perfil = j.perfil_id where id = q.id;
  return jsonb_build_object('ok', true, 'repetida', false);
end $$;

-- «Una comida nueva»: una ficha de preparación vacía, en la categoría «Comida del personal». Se puede anotar ya (sale «sin costo todavía»); qué lleva
-- lo escribe el jefe en «Recetas por revisar» y lo publica quien publica las demás.
create function public.inv_fuera_venta_comida_nueva(p_credencial text, p_area text, p_empleado uuid, p_id uuid, p_nombre text, p_local text default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare j record; v_nombre text := regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'); v_cat uuid; r public.inv_recetas;
begin
  select * into j from public._inv_fuera_venta_quien(p_credencial, p_area, p_empleado, p_local);
  if p_id is null or length(v_nombre) not between 3 and 60 then raise exception 'poné el nombre de la comida (de 3 a 60 letras)' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('326:comida:' || p_area, 0));      -- dos tablets con el mismo nombre: una sola ficha
  select * into r from public.inv_recetas x where x.id = p_id or (x.activa and public._recetario_area_jefe(x.area) = p_area and lower(btrim(x.nombre)) = lower(v_nombre)) order by x.id = p_id desc, x.tipo = 'preparacion' desc limit 1;
  if found then
    if r.id = p_id and lower(btrim(r.nombre)) = lower(v_nombre) then return jsonb_build_object('ok', true, 'id', r.id, 'nombre', r.nombre, 'nueva', false); end if;
    raise exception 'ya hay una ficha «%»: elegila de la lista', r.nombre using errcode = '22023';
  end if;
  insert into public.inv_receta_categorias (area, nombre, orden) values (p_area, 'Comida del personal', 90) on conflict (area, lower(btrim(nombre))) do nothing;
  select c.id into v_cat from public.inv_receta_categorias c where c.area = p_area and lower(btrim(c.nombre)) = 'comida del personal';
  if (select count(*) from public.inv_recetas x where x.categoria_id = v_cat and x.creado_en > now() - interval '1 day') >= 10 then
    raise exception 'ya se crearon 10 comidas hoy: avisale al encargado' using errcode = '54000';
  end if;
  insert into public.inv_recetas (id, nombre, area, tipo, categoria_id, creado_por) values (p_id, v_nombre, p_area, 'preparacion', v_cat, j.perfil_id);
  return jsonb_build_object('ok', true, 'id', p_id, 'nombre', v_nombre, 'nueva', true);
end $$;

-- ── 5. Los tres renglones, con su costo (solo gerencia) ────────────────────────────────────────────────────────────
create function public.inv_fuera_venta_costo(p_local text, p_desde date, p_hasta date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp set jit = off as $$
declare v_hoy date := public._recetario_hoy();
begin
  if not coalesce(public._fe_puede_local(p_local), false) then
    raise exception 'Solo el dueño, el contador y el manager de ese local ven el costo de las cortesías y de la comida del personal' using errcode = '42501';
  end if;
  perform public._inv_vinculos_rol(p_local);         -- cuenta activa y locales estrictos (D-G28-3)
  if (p_desde < p_hasta and p_hasta <= v_hoy + 1 and p_hasta - p_desde <= 400) is not true then
    raise exception 'el período va de un día a otro posterior, hasta hoy y de no más de 400 días' using errcode = '22023';
  end if;
  return (
    with ff as materialized (select x.* from public._inv_fuera_venta(p_local, p_desde, p_hasta) x),
    f as materialized (select x.*, row_number() over (order by x.momento, x.fuente, x.id, x.factura, x.codigo) as n from ff x where x.fuente <> 'sin_comida'),
    c as materialized (select * from public._inv_fichas_costo(p_local, (select array_agg(f.receta_id order by f.n) from f where f.vale and f.receta_id is not null), (select array_agg(f.dia order by f.n) from f where f.vale and f.receta_id is not null))),
    pc as materialized (
      select d.dia, z.producto_id, z.referencia from (select f.dia, array_agg(distinct f.producto_id) as ps from f where f.vale and f.producto_id is not null group by f.dia) d
        cross join lateral public._inv_costos_a_fecha(p_local, d.dia, d.ps) z),
    x as materialized (
      select f.*, coalesce(r.nombre, p.nombre, f.nombre_pos) as nombre, f.cantidad * coalesce(c.costo, pc.referencia) as bruto, a.turno as turno_nota,
             case when f.fuente = 'generica' then 'sin_detalle' when c.completo or pc.referencia is not null then 'completo' when c.costo > 0 then 'al_menos' else 'sin_costo' end as estado,
             case when f.fuente = 'pos_sin_ficha' then '[{"tipo": "codigo_sin_ficha"}]'::jsonb when not f.vale and f.producto_id is not null then '[{"tipo": "cambio_unidad"}]'::jsonb
                  when f.producto_id is not null and pc.referencia is null then '[{"tipo": "producto_sin_costo"}]'::jsonb else coalesce(c.faltan, '[]'::jsonb) end as faltan,
             a.por_que, a.nota, a.area as area_nota, a.recibida_en, a.momento as anotada, coalesce(e.full_name, pf.full_name) as quien, dv.nombre as aparato,
             -- caso 31: la misma ficha, el mismo día, por el PoS y por la app
             f.receta_id is not null and exists (select 1 from f g where g.receta_id = f.receta_id and g.dia = f.dia and (g.fuente = 'app') <> (f.fuente = 'app')) as repetido,
             f.fuente = 'app' and exists (select 1 from f g join public.inv_consumo_fuera_venta z on z.id = g.id where g.fuente = 'app' and g.dia = f.dia and public._inv_fuera_venta_repetida(a, z)) as repetido_app
        from f left join c on c.receta_id = f.receta_id and c.dia = f.dia and f.vale left join pc on pc.producto_id = f.producto_id and pc.dia = f.dia and f.vale
        left join public.inv_recetas r on r.id = f.receta_id left join public.inv_productos p on p.id = f.producto_id
        left join public.inv_consumo_fuera_venta a on a.id = f.id left join public.employees e on e.id = a.empleado_id left join public.profiles pf on pf.id = a.perfil_id left join public.inv_dispositivos dv on dv.id = a.dispositivo_id),
    dv as (select distinct (tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia from public.pos_ndf_tickets tk      -- los días con venta que ya terminaron
             where tk.local = p_local and tk.estado = 'C' and tk.fecha_registra >= (p_desde::timestamp at time zone 'America/Costa_Rica') and tk.fecha_registra < (least(p_hasta, v_hoy)::timestamp at time zone 'America/Costa_Rica')),
    sin as materialized (select dv.dia from dv where not exists (select 1 from ff f where f.dia = dv.dia and f.renglon = 'personal' and f.area = 'cocina')),
    uno as (select min(z.dia) as dia from public.inv_consumo_fuera_venta z where z.location_id = p_local and z.motivo in ('personal', 'sin_comida') and z.area = 'cocina' and z.anulada_en is null)
    select jsonb_build_object('local', p_local, 'desde', p_desde, 'hasta', p_hasta,
      'renglones', (select jsonb_object_agg(q.r, public._inv_monto(z.suma, z.falta > 0 or case q.r when 'personal' then exists (select 1 from sin) else exists (select 1 from x where x.estado = 'sin_detalle') end)
                                                           || jsonb_build_object('anotaciones', z.n, 'sin_costo', z.falta, 'cantidad', trim_scale(z.cant)))
                      from unnest(array['personal', 'cortesia_comida', 'cortesia_bebida']) q(r) cross join lateral (
                        select coalesce(sum(x.bruto) filter (where x.estado in ('completo', 'al_menos')), 0) as suma, count(*) as n, count(*) filter (where x.estado <> 'completo') as falta, coalesce(sum(x.cantidad), 0) as cant from x where x.renglon = q.r) z),
      'sin_costo', (select count(*) from x where x.estado in ('al_menos', 'sin_costo')),
      'sin_detalle', (select coalesce(sum(x.cantidad), 0) from x where x.estado = 'sin_detalle'),
      -- días con venta y sin nada anotado, desde la primera vez que se anotó; el de hoy todavía no terminó. null = nunca se anotó
      'empezo', (select uno.dia from uno),
      'dias_sin_personal', coalesce((select jsonb_agg(sin.dia order by sin.dia) from sin, uno where sin.dia >= uno.dia), '[]'::jsonb),
      'dias_con_venta', (select count(*) from dv), 'dias_anotados', (select count(*) from dv) - (select count(*) from sin),
      'dias_antes', (select count(*) from sin, uno where sin.dia < uno.dia),
      'dias_sin_comida', coalesce((select jsonb_agg(jsonb_build_object('id', ff.id, 'dia', ff.dia) order by ff.dia desc) from ff where ff.fuente = 'sin_comida'), '[]'::jsonb),
      'facturas_sin_cobrar', (select count(distinct x.factura) from x where x.sin_cobro),
      -- los códigos de cortesía del PoS vistos en 180 días y a qué ficha están ligados hoy: es la pantalla para ligarlos
      'codigos', coalesce((select jsonb_agg(jsonb_build_object('codigo', pp.codigo, 'nombre', pp.nombre, 'cantidad', (select coalesce(sum(x.cantidad), 0) from x where x.codigo = pp.codigo and x.fuente = 'generica'),
            'ficha', r.nombre, 'desde', case when v.id is not null then coalesce(v.vigente_desde, (v.creado_en at time zone 'America/Costa_Rica')::date) end, 'no_gasta', coalesce(v.destino = 'no_gasta', false),
            'publicada', case when r.id is not null then public._recetario_vigente(r.id, p_local, v_hoy) is not null end) order by pp.nombre, pp.codigo)
          from public.pos_productos pp left join lateral public._inv_receta_pos_vigente(p_local, pp.codigo, v_hoy) v on true left join public.inv_recetas r on r.id = v.receta_id
         where pp.local = p_local and pp.familia = 17 and pp.visto_hasta >= v_hoy - 180), '[]'::jsonb),
      'filas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'fuente', x.fuente, 'renglon', x.renglon, 'dia', x.dia, 'momento', x.momento, 'turno', case when x.fuente = 'app' then x.turno_nota end,
            'nombre', x.nombre, 'nombre_pos', case when x.fuente in ('detalle', 'ligada') then x.nombre_pos end, 'sin_cobro', x.sin_cobro, 'cantidad', trim_scale(x.cantidad), 'unidad', x.unidad, 'estado', x.estado, 'faltan', x.faltan, 'por_que', x.por_que, 'nota', x.nota,
            'area', x.area_nota, 'quien', x.quien, 'aparato', x.aparato, 'repetido', x.repetido, 'repetido_app', x.repetido_app, 'factura', case when x.fuente = 'generica' or x.sin_cobro then x.factura end, 'codigo', case when x.fuente = 'generica' then x.codigo end,
            'se_puede', x.fuente = 'generica' and x.dia >= v_hoy - 14, 'tarde', coalesce(date_trunc('month', public._inv_fuera_venta_dia(x.anotada)) > date_trunc('month', x.dia), false))
            || public._inv_monto(case when x.estado in ('completo', 'al_menos') then x.bruto end, x.estado <> 'completo') order by x.dia desc, x.momento desc, x.n) from x), '[]'::jsonb),
      'anuladas', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'motivo', a.motivo, 'dia', a.dia, 'nombre', coalesce(r.nombre, p.nombre), 'cantidad', trim_scale(a.cantidad), 'unidad', a.unidad, 'quien', coalesce(e.full_name, pf.full_name),
            'anulo', coalesce(e2.full_name, p2.full_name), 'anulada_en', a.anulada_en) order by a.dia desc, a.momento desc, a.id)
          from public.inv_consumo_fuera_venta a left join public.inv_recetas r on r.id = a.receta_id left join public.inv_productos p on p.id = a.producto_id left join public.employees e on e.id = a.empleado_id left join public.profiles pf on pf.id = a.perfil_id
          left join public.employees e2 on e2.id = a.anulada_empleado left join public.profiles p2 on p2.id = a.anulada_perfil
         where a.location_id = p_local and a.anulada_en is not null and a.motivo <> 'sin_comida' and a.dia >= p_desde and a.dia < p_hasta), '[]'::jsonb)));
end $$;
comment on function public.inv_fuera_venta_costo(text, date, date) is
  'Mig 326. Comida del personal, cortesías de comida y cortesías de bebida en [A, B), con su costo por receta de cada día; lo que no tiene costo, lo que no dice qué fue y los días sin anotar. Solo lectura. Dueño, contador y manager de ese local.';

-- ── 6. «Debió gastarse» con lo anotado (edita la 322) ──────────────────────────────────────────────────────────────
-- Cada trío: viejo, nuevo, cuántas veces está. Conserva dueño, permisos y atributos.
create function pg_temp.editar326(p_sig text, variadic p_trios text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_trios, 1) by 3 loop
    n := (length(v) - length(replace(v, p_trios[i], ''))) / length(p_trios[i]);
    if n <> p_trios[i + 2]::int then raise exception '326: en % el texto % aparece % veces (se esperaban %)', p_sig, left(p_trios[i], 80), n, p_trios[i + 2]; end if;
    v := replace(v, p_trios[i], p_trios[i + 1]);
  end loop;
  execute v;
end $$;

select pg_temp.editar326('public._inv_teorico_nucleo(text,date,date)',
  $a$select tk.id, (tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia from public.pos_ndf_tickets tk$a$,
  $b$select tk.id, (tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia, public._pos_sin_cobrar(tk) as sin_cobro from public.pos_ndf_tickets tk$b$, '1',
  $a$floor(coalesce(ln.cantidad, 0) + 0.5) as uds$a$,
  $b$floor(coalesce(ln.cantidad, 0) + 0.5) as uds, t.sin_cobro or floor(coalesce(ln.monto, 0) * 100 + 0.5) = 0 as gratis      -- 326: lo de una factura sin cobrar es cortesía; `cts` no cambia (cobertura = Ventas)$b$, '1',
  $a$filter (where vl.cts <> 0)$a$, $b$filter (where not vl.gratis)$b$, '1',
  $a$filter (where vl.cts = 0)$a$, $b$filter (where vl.gratis)$b$, '1',
  $a$     where p.location_id = p_local and p.vigente
     order by sg.ini, p.pos_codigo,$a$,
  $b$     where p.location_id = p_local and p.vigente
       -- 326: un código de cortesía (familia 17) no trae su ficha por acá: entra por `fv`, y solo desde su fecha. Si no, ligarlo hoy metía sus productos en períodos de antes
       and (p.pos_codigo in (select v.codigo from v) or p.pos_codigo not in (select vl.codigo from vl where vl.familia = 17 union select btrim(pp.codigo) from public.pos_productos pp where pp.local = p_local and pp.familia = 17))
     order by sg.ini, p.pos_codigo,$b$, '1',
  $a$  dx as materialized (       -- a qué tramo va cada día$a$,
  $b$  fv0 as materialized (select f.*, (select max(sg.ini) from sg where sg.ini <= f.dia) as ini from public._inv_fuera_venta(p_local, p_desde, p_hasta) f),      -- 326: lo que salió sin cobrarse
  fv as materialized (       -- 326: lo anotado, con el tramo de su día. Lo que el PoS marcó en ₡0 con su plato ya está en `v`
    select f.id, f.dia, f.renglon = 'personal' as personal, f.receta_id, f.producto_id, f.cantidad, f.ini from fv0 f where f.vale and f.fuente in ('app', 'detalle', 'ligada')),
  dx as materialized (       -- a qué tramo va cada día$b$, '1',
  $a$from (select distinct lk.ini, lk.receta_id from lk where lk.receta_id is not null) q join vig on$a$,
  $b$from (select lk.ini, lk.receta_id from lk where lk.receta_id is not null union select fv.ini, fv.receta_id from fv where fv.receta_id is not null) q join vig on$b$, '1',
  $a$sum(q.uds_cero * u.cantidad) as cortesia
      from (select cs.codigo, cs.receta_id, mp.rep, mp.jini, sum(cs.uds * cs.porciones / f.porciones) as uds, sum(cs.uds_cero * cs.porciones / f.porciones) as uds_cero   -- en tandas$a$,
  $b$sum(q.uds_cero * u.cantidad) as cortesia, sum(q.uds_personal * u.cantidad) as personal
      from (select cs.codigo, cs.receta_id, mp.rep, mp.jini, sum(cs.uds * cs.porciones / f.porciones) as uds, sum(cs.uds_cero * cs.porciones / f.porciones) as uds_cero, 0::numeric as uds_personal   -- en tandas$b$, '1',
  $a$join mp on mp.ini = cs.ini and mp.raiz = cs.receta_id group by cs.codigo, cs.receta_id, mp.rep, mp.jini) q$a$,
  $b$join mp on mp.ini = cs.ini and mp.raiz = cs.receta_id group by cs.codigo, cs.receta_id, mp.rep, mp.jini
            union all      -- 326: lo anotado, en tandas, con la ficha de su día. Su código es '·app': no es una venta
            select '·app', fv.receta_id, mp.rep, mp.jini, 0, coalesce(sum(fv.cantidad / f.porciones) filter (where not fv.personal), 0), coalesce(sum(fv.cantidad / f.porciones) filter (where fv.personal), 0)
              from fv join vig on vig.ini = fv.ini and vig.receta_id = fv.receta_id join fic f on f.ver = vig.ver and f.porciones is not null
              join mp on mp.ini = fv.ini and mp.raiz = fv.receta_id group by fv.receta_id, mp.rep, mp.jini) q$b$, '1',
  $a$group by q.codigo, q.receta_id, u.insumo_id, u.juego),
  cod as$a$,
  $b$group by q.codigo, q.receta_id, u.insumo_id, u.juego
    union all select '·app', null::uuid, z.insumo_id, z.dia, 0, coalesce(sum(z.cant) filter (where not z.personal), 0), coalesce(sum(z.cant) filter (where z.personal), 0) from fvp z group by z.insumo_id, z.dia),
  cod as$b$, '1',
  $a$  uso as materialized (      -- por código, ficha, ingrediente y juego$a$,
  $b$  fvp as materialized (      -- 326: un producto anotado tal cual, dicho en un ingrediente suyo; solo si alguna ficha lo lleva (si no, va en `sueltos`)
    select distinct on (fv.id) fv.id, fv.personal, vin.insumo_id, vin.dia, fv.cantidad * vin.da as cant from fv join vin on vin.producto_id = fv.producto_id and vin.dia <= fv.dia and vin.fin > fv.dia
     where vin.da is not null order by fv.id, vin.insumo_id),
  uso as materialized (      -- por código, ficha, ingrediente y juego$b$, '1',
  $a$'v', uso.vendido, 'k', uso.cortesia)) from uso)$a$, $b$'v', uso.vendido, 'k', uso.cortesia, 's', uso.personal)) from uso)$b$, '1',
  $a$'cortesias_sin_detalle', (select coalesce(sum(vl.uds), 0) from vl where vl.familia = 17),$a$,
  $b$'cortesias_sin_detalle', (select coalesce(sum(f.cantidad), 0) from fv0 f where f.fuente = 'generica'),
    'anotado', jsonb_build_object(      -- 326
      'personal', (select count(*) from fv where fv.personal), 'cortesias', (select count(*) from fv where not fv.personal),
      'sueltos', coalesce((select jsonb_agg(jsonb_build_object('p', z.producto_id, 'q', z.q)) from (select fv.producto_id, sum(fv.cantidad) as q from fv
                    where fv.producto_id is not null and not exists (select 1 from fvp where fvp.id = fv.id) group by fv.producto_id) z), '[]'::jsonb))
      -- lo que no se sabe y sigue adentro de la diferencia y del costo del área: fichas que no dicen todo (o un producto en otra unidad), genéricas y días sin comida anotada.
      -- `por_area`: lo mismo, según la ficha (o dónde se anotó el producto). La comida de un día es de Cocina; una genérica no dice de cuál es: va en las dos
      || (select jsonb_build_object('por_saber', jsonb_build_object('personal', q.pb + q.pc, 'cortesia', q.cb + q.cc, 'genericas', q.g, 'dias', q.d),
                 'por_area', jsonb_build_object('barra', jsonb_build_object('personal', q.pb, 'cortesia', q.cb, 'genericas', q.g, 'dias', 0), 'cocina', jsonb_build_object('personal', q.pc, 'cortesia', q.cc, 'genericas', q.g, 'dias', q.d)))
            from (select count(*) filter (where z.falta and z.personal and z.barra) as pb, count(*) filter (where z.falta and z.personal and not z.barra) as pc,
                         count(*) filter (where z.falta and not z.personal and z.barra) as cb, count(*) filter (where z.falta and not z.personal and not z.barra) as cc, count(*) filter (where z.fuente = 'generica') as g,
                         (select count(*) from dx where not exists (select 1 from fv0 where fv0.dia = dx.dia and fv0.renglon = 'personal' and fv0.area = 'cocina')) as d
                    from (select f.fuente, f.renglon is not distinct from 'personal' as personal, coalesce(rr.area, f.area, case f.renglon when 'cortesia_bebida' then 'barra' end, 'cocina') = 'barra' as barra,
                                 f.fuente not in ('sin_comida', 'generica') and (not f.vale or (f.receta_id is not null and (vig.ver is null or mal.raiz is not null))) as falta
                            from fv0 f left join public.inv_recetas rr on rr.id = f.receta_id left join vig on vig.ini = f.ini and vig.receta_id = f.receta_id left join mal on mal.ini = f.ini and mal.raiz = f.receta_id) z) q),$b$, '1');

select pg_temp.editar326('public.inv_consumo_teorico(text,date,date)',
  $a$'cortesia', round(x.k, 4), 'total', round(x.v + x.k, 4))$a$, $b$'cortesia', round(x.k, 4), 'personal', round(x.s, 4), 'total', round(x.v + x.k + x.s, 4))$b$, '1',
  $a$sum(u.k) as k from jsonb_to_recordset(n->'usos') u(i uuid, v numeric, k numeric)$a$, $b$sum(u.k) as k, sum(u.s) as s from jsonb_to_recordset(n->'usos') u(i uuid, v numeric, k numeric, s numeric)$b$, '1',
  $a$'personal_en_pos', n->'personal_en_pos')$a$, $b$'personal_en_pos', n->'personal_en_pos', 'anotado', n->'anotado')$b$, '1');

select pg_temp.editar326('public.inv_consumo_producto(text,text,date,date,uuid)',
  $a$u(c text, r uuid, i uuid, j date, v numeric, k numeric)),$a$, $b$u(c text, r uuid, i uuid, j date, v numeric, k numeric, s numeric)),$b$, '1',
  $a$sum(us.v) as v, sum(us.k) as k from us group by us.i, us.j$a$, $b$sum(us.v) as v, sum(us.k) as k, sum(us.s) as s from us group by us.i, us.j$b$, '1',
  $a$us.v, us.k from us where$a$, $b$us.v, us.k, us.s from us where$b$, '1',
  $a$when 'ingrediente' then us.k else us.k * ci.costo end as k$a$, $b$when 'ingrediente' then us.k else us.k * ci.costo end as k,
           case gt.tipo when 'producto' then us.s / q.da when 'ingrediente' then us.s else us.s * ci.costo end as s$b$, '1',
  $a$sum(uj.k) as k, bool_or(uj.v is null) as parte$a$, $b$sum(uj.k) as k, sum(uj.s) as s, bool_or(uj.v is null) as parte$b$, '1',
  $a$te.k as cortesia, te.v + te.k as debio$a$, $b$te.k as cortesia, te.s as personal, te.v + te.k as debio$b$, '1',
  $a$re.gasto - te.v - te.k$a$, $b$re.gasto - te.v - te.k - te.s$b$, '2',      -- 326: lo del personal no es diferencia (D-RC-7)
  $a$te.v + te.k$a$, $b$te.v + te.k + te.s$b$, '3',
  $a$v_ids uuid[]; v_res jsonb;$a$, $b$v_ids uuid[]; v_res jsonb; v_fp boolean; v_fc boolean; v_p boolean; v_c boolean; v_po boolean; v_co boolean; v_q jsonb; v_qo jsonb;$b$, '1',
  $a$  v_rubro := case p_area when$a$, $b$  -- 326: ¿falta saber algo de la comida del personal? ¿y de las cortesías? Con eso, ningún total sale firme
  v_fp := (n->'anotado'->'por_saber'->>'personal')::int + (n->'anotado'->'por_saber'->>'dias')::int > 0;
  v_fc := (n->'anotado'->'por_saber'->>'cortesia')::int + (n->'anotado'->'por_saber'->>'genericas')::int > 0;
  -- lo de esta área, y lo de la otra: un dato que falta en una no tapa un «de más» de la otra, salvo en lo que usan las dos
  v_q := n->'anotado'->'por_area'->(case when p_area = 'barra' then 'barra' else 'cocina' end); v_qo := n->'anotado'->'por_area'->(case when p_area = 'barra' then 'cocina' else 'barra' end);
  v_p := (v_q->>'personal')::int + (v_q->>'dias')::int > 0; v_c := (v_q->>'cortesia')::int + (v_q->>'genericas')::int > 0;
  v_po := (v_qo->>'personal')::int + (v_qo->>'dias')::int > 0; v_co := (v_qo->>'cortesia')::int + (v_qo->>'genericas')::int > 0;
  v_rubro := case p_area when$b$, '1',
  $a$select gt.*, v_sin_dias > 0 or$a$, $b$select gt.*, re.compartido or ot.g is not null as cruza, v_p or v_c or ((re.compartido or ot.g is not null) and (v_po or v_co)) or v_sin_dias > 0 or$b$, '1',      -- 326: lo que no se sabe de la comida o de las cortesías puede explicar un «de más»
  $a$'incompleto', z.falta)$a$, $b$'incompleto', z.falta or v_fc)$b$, '1',
  $a$'personal_anotado', null,$a$, $b$'anotado', n->'anotado',
      -- 326 · el costo del área (RC-14): lo gastado menos lo que se fue aparte, de los MISMOS productos que suma `gasto`. Lo que no se sabe de lo aparte lo hace un techo;
      -- un producto sin consumo o sin costo, un piso. Firme, solo si no falta nada
      'costo_area', (select jsonb_build_object('gasto', w.gasto, 'aparte', w.aparte, 'firme', not w.fg and not w.fa and round(w.g - w.a, 2) >= 0, 'pasado', round(w.g - w.a, 2) < 0, 'techo', w.fa, 'piso', w.fg, 'sin_restar', w.sin_restar,
                                              'crc', case when (w.gasto->>'crc') is null or round(w.g - w.a, 2) < 0 or ((w.fg or w.fa) and round(w.g - w.a, 2) = 0) then null else round(w.g - w.a, 2) end)
                       from (select q.*, public._inv_monto(q.g, q.fg) as gasto, public._inv_monto(q.a, q.fa) as aparte
                               from (select (r->>'se_gasto_crc')::numeric as g, z.a + z.b as a, z.falta as sin_restar, z.falta or v_fp or v_fc as fa,
                                            (select coalesce(bool_or(fr.se_gasto is null or fr.se_gasto < 0 or (fr.se_gasto > 0 and fr.colones is null)), false) from fr where fr.orden = 1 and not coalesce(fr.compartido, false)) as fg
                       from (select coalesce(sum((gr.cortesia + gr.personal) * gr.costo) filter (where g2.resta), 0) as a, coalesce(bool_or(g2.suma and (gr.parte or (not g2.resta and gr.cortesia + gr.personal <> 0))), false) as falta,
                                    (select coalesce(sum(so.q * fr.colones / fr.se_gasto), 0) from jsonb_to_recordset(n->'anotado'->'sueltos') so(p uuid, q numeric)
                                       join fr on fr.producto_id = so.p and fr.orden = 1 and fr.se_gasto > 0 and fr.colones is not null and not coalesce(fr.compartido, false)) as b
                               from gr cross join lateral (select gr.gasto is not null and gr.costo is not null and not gr.compartido as resta,
                                                                  exists (select 1 from fr join pr on pr.id = fr.producto_id where pr.g = gr.g and fr.orden = 1 and fr.se_gasto > 0 and fr.colones is not null and not coalesce(fr.compartido, false)) as suma) g2) z) q) w),$b$, '1',
  $a$'cortesia_crc', round(sum(cmp.cortesia * cmp.costo), 2),$a$, $b$'cortesia_crc', round(sum(cmp.cortesia * cmp.costo), 2), 'personal', public._inv_monto(sum(cmp.personal * cmp.costo), v_p or (v_po and coalesce(bool_or(cmp.cruza), false))), 'cortesia', public._inv_monto(sum(cmp.cortesia * cmp.costo), v_c or (v_co and coalesce(bool_or(cmp.cruza), false))),$b$, '1',
  $a$'cortesia', round(gr.cortesia, 4), 'debio'$a$, $b$'cortesia', round(gr.cortesia, 4), 'personal', round(gr.personal, 4), 'debio'$b$, '1',
  $a$        'sin_ligar', (select jsonb_build_object('codigos', count(*)$a$,
  $b$        'anotado', coalesce((select jsonb_agg(jsonb_build_object('nombre', coalesce(rr.nombre, 'el producto, tal cual'), 'cortesia', round(x.k, 4), 'personal', round(x.s, 4)) order by x.k + x.s desc nulls last, x.r)      -- 326
                       from (select uj.r, sum(uj.k) as k, sum(uj.s) as s from uj where uj.g = d.g and uj.c = '·app' group by uj.r) x left join public.inv_recetas rr on rr.id = x.r), '[]'::jsonb),
        'sin_ligar', (select jsonb_build_object('codigos', count(*)$b$, '1');

-- ── 7. Permisos ────────────────────────────────────────────────────────────────────────────────────────────────────
do $acl326$
declare f text;
begin
  foreach f in array array['_inv_fuera_venta_candado()', '_inv_fuera_venta_dia(timestamptz)', '_inv_fuera_venta_turno(timestamptz)', '_inv_monto(numeric,boolean)', '_pos_sin_cobrar(public.pos_ndf_tickets)', '_inv_fuera_venta_repetida(public.inv_consumo_fuera_venta,public.inv_consumo_fuera_venta)', '_inv_fuera_venta(text,date,date)', '_inv_fichas_costo(text,uuid[],date[])', '_inv_fuera_venta_quien(text,text,uuid,text)',
      'inv_fuera_venta_jefe(text,text,uuid,text)', 'inv_fuera_venta_anotar(text,text,uuid,jsonb,text)', 'inv_fuera_venta_anular(text,text,uuid,uuid,text)', 'inv_fuera_venta_comida_nueva(text,text,uuid,uuid,text,text)', 'inv_fuera_venta_costo(text,date,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $acl326$;
-- del aparato, sin sesión: la credencial es la llave (como la 244, la 292 y la 307). Con sesión, sin credencial: gerencia
grant execute on function public.inv_fuera_venta_jefe(text, text, uuid, text) to anon, authenticated;
grant execute on function public.inv_fuera_venta_anotar(text, text, uuid, jsonb, text) to anon, authenticated;
grant execute on function public.inv_fuera_venta_anular(text, text, uuid, uuid, text) to anon, authenticated;
grant execute on function public.inv_fuera_venta_comida_nueva(text, text, uuid, uuid, text, text) to anon, authenticated;
grant execute on function public.inv_fuera_venta_costo(text, date, date) to authenticated;

commit;
