-- 352 (bloque operacion5) · Códigos del PoS que se reutilizan: nombre y categoría por vigencia, y bloque del tasting
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-352). Vía: merge → Branching.
--
-- Pedido del dueño (31-dic): el PoS reutilizó cuatro códigos viejos de «MENU AÑO NUEVO» para el tasting de Año Nuevo. Desde
-- la jornada del 31-dic-2026, solo en santa-teresa: 192 TASTING (1 = 1 persona; un menú son 2), 691 SAKE TASTING x2, 680 CAVA
-- TASTING x2 y 694 PANNA COTTA TASTING (a ₡0, parte del menú).
--
-- Qué hace:
--   1. `pos_producto_vigencias`: qué fue cada código y en qué jornadas (nombre, categoría, y si es el tasting o parte del
--      menú). Sirve para cualquier otro código que se reutilice: una fila más, en otra migración.
--   2. `pos_ventas_productos`, `_pos_mix_facturas` y `pos_catalogo_productos` toman la categoría de la vigencia (si tiene); si
--      no, la de siempre. Un reporte que cruza años trae una fila por vigencia, cada una con su nombre.
--   3. `pos_producto_ajuste_guardar`: en un código reutilizado cambia la categoría de la vigencia de hoy, no la de antes.
--   4. `pos_catalogo_absorber`: una factura vieja reenviada recupera el nombre con que se vendió.
--   5. `club_excepciones__nucleo`: 680, 691 y 694 a ₡0 no son «línea a ₡0 fuera de cortesías» desde esa jornada.
--   6. `pos_ventas_tasting` (nueva, solo lectura): menús, personas, venta neta, lo incluido y las mesas a revisar, por
--      JORNADA del lote de cierre y de todos los canales.
--
-- LAS PERSONAS no se calculan acá: entran ya resueltas por el Edge (`src/shared/ndf/tastingNdf.ts`: el mayor entre PAX y
-- tasting). «A revisar» se DERIVA de las líneas al leer: ningún valor nuevo en `pax_alerta` (tiene un check que tumbaría el
-- lote) y ningún orden obligado entre el Edge y esta migración. `pos_ventas_tasting` aplica la misma regla sobre lo guardado,
-- así una factura que entró con el Edge anterior también da bien en el bloque.
--
-- La jornada de una factura suelta es la de `_pos_jornada` (284: día de Costa Rica de la hora menos 5 h); el mismo corte usa el Edge.
--
-- Las funciones largas se editan por reemplazo exacto sobre su cuerpo VIGENTE (como la 306): se compara antes la huella (md5 del
-- cuerpo sin espacios), cada texto tiene que aparecer UNA vez y al final se compara la huella que queda.
--
-- NO toca: pos_ndf_ingestar, pax_alerta, la venta neta, cash_movements (I5), propinas, sagrados, la regla de día de Ventas.
-- Sin pg_net. Vuelta atrás: scripts/sql/352_rollback.sql. Pruebas: scripts/sql/352_pruebas.py.

begin;
set local lock_timeout = '5s';

-- ── 0. Guarda (R13) ──────────────────────────────────────────────────────────────────────────────────────────────
do $guarda352$
declare v text;
begin
  if to_regclass('public.pos_producto_vigencias') is not null then
    raise exception '352: pos_producto_vigencias ya existe: se para sin tocar nada';
  end if;
  if md5(regexp_replace((select prosrc from pg_proc where oid = to_regprocedure('public._pos_jornada(timestamptz)')), '\s', '', 'g'))
     is distinct from 'c1bbb095bd3c1ebac684d35880fff01b' then
    raise exception '352: _pos_jornada (284) falta o cambió: se para sin tocar nada';
  end if;
  if to_regprocedure('public._pos_area_norm(text)') is null or to_regprocedure('public._pos_mesa_norm(text)') is null then
    raise exception '352: faltan _pos_area_norm o _pos_mesa_norm (284): se para sin tocar nada';
  end if;
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._pos_mix_facturas(text,date,date)', 'fb4e744ba80bcfeada5460f8fb25bb8c'),
      ('public.pos_ventas_productos(text,date,date)', '30e853866ef2346fd1359afa82e28836'),
      ('public.pos_catalogo_productos(text)', '230c1b3654784a44c4e2a49eee666f98'),
      ('public.pos_producto_ajuste_guardar(text,text,integer,text,text)', 'b66e3c91da3f662245c5fd3418798d11'),
      ('public.pos_catalogo_absorber(uuid[])', '75d332953001efe0734e99759106be19'),
      ('public.club_excepciones__nucleo(date,date,text,text)', 'f9b2a67b83f780462f8f43ff932f94aa')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '352: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda352$;

create function pg_temp.editar352(p_sig text, variadic p_pares text[]) returns void language plpgsql as $$
declare v text := pg_get_functiondef(to_regprocedure(p_sig)); i int; n int;
begin
  for i in 1 .. array_length(p_pares, 1) by 2 loop
    n := (length(v) - length(replace(v, p_pares[i], ''))) / length(p_pares[i]);
    if n <> 1 then raise exception '352: en % el texto % aparece % veces (se esperaba 1)', p_sig, left(p_pares[i], 80), n; end if;
    v := replace(v, p_pares[i], p_pares[i + 1]);
  end loop;
  execute v;
end $$;

-- ── 1. Qué fue cada código, y cuándo ────────────────────────────────────────────────────────────────────────────
create table public.pos_producto_vigencias (
  local     text not null,
  codigo    text not null check (codigo = btrim(codigo) and codigo <> ''),
  desde     date not null,
  hasta     date,                                       -- incluida; null = sigue
  nombre    text not null check (nombre = btrim(nombre) and nombre <> ''),
  -- null = la de siempre (pos_producto_ajustes o su familia)
  categoria text check (categoria in ('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros')),
  -- 'tasting' = 1 unidad es 1 persona del menú (2 = un menú) · 'incluido' = a ₡0 es parte del menú: ni cortesía ni regalía
  tipo      text check (tipo in ('tasting', 'incluido')),
  primary key (local, codigo, desde),
  check (hasta is null or hasta >= desde)
);
create unique index pos_producto_vigencias_abierta_uq on public.pos_producto_vigencias (local, codigo) where hasta is null;
comment on table public.pos_producto_vigencias is
  'Mig 352. Códigos del PoS reutilizados: qué fue cada uno y en qué jornadas. Solo tienen filas los códigos reutilizados; las vigencias de un código no se pisan. La carga una migración; la app solo cambia la categoría de la vigencia de hoy (pos_producto_ajuste_guardar). Sin lectura por la API.';
alter table public.pos_producto_vigencias enable row level security;
revoke all on table public.pos_producto_vigencias from public, anon, authenticated;

-- Lo de antes: el nombre con que se vendió por última vez, sacado de las propias ventas.
insert into public.pos_producto_vigencias (local, codigo, desde, hasta, nombre)
select distinct on (btrim(l.codigo_producto)) t.local, btrim(l.codigo_producto), date '2000-01-01', date '2026-12-30', btrim(l.nombre)
  from public.pos_ndf_ticket_lines l
  join public.pos_ndf_tickets t on t.id = l.ticket_id
 where t.local = 'santa-teresa' and btrim(l.codigo_producto) in ('192', '680', '691', '694')
   and public._pos_jornada(t.fecha_registra) < date '2026-12-31' and nullif(btrim(l.nombre), '') is not null
 order by btrim(l.codigo_producto), t.fecha_registra desc, l.nombre;

insert into public.pos_producto_vigencias (local, codigo, desde, nombre, categoria, tipo) values
  ('santa-teresa', '192', '2026-12-31', 'TASTING',             'menu_especial', 'tasting'),
  ('santa-teresa', '691', '2026-12-31', 'SAKE TASTING x2',     'bebida',        'incluido'),
  ('santa-teresa', '680', '2026-12-31', 'CAVA TASTING x2',     'bebida',        'incluido'),
  ('santa-teresa', '694', '2026-12-31', 'PANNA COTTA TASTING', 'comida',        'incluido');

-- ── 2. Las funciones que ya existen ──────────────────────────────────────────────────────────────────────────────
select pg_temp.editar352('public._pos_mix_facturas(text,date,date)',
  $a$           w.fecha_cierra is null as abierto,
$a$,
  $b$           w.fecha_cierra is null as abierto,
           public._pos_jornada(w.fecha_registra) as jor,   -- 352: jornada de la factura, para las vigencias
$b$,
  $a$           public.pos_categoria_efectiva(ln.familia, fa.categoria, a.categoria) as categoria
    -- Desde$a$,
  $b$           public.pos_categoria_efectiva(ln.familia, fa.categoria, coalesce(v.categoria, a.categoria)) as categoria,
           v.tipo = 'incluido' as incluido   -- 352: parte del menú, no es regalía
    -- Desde$b$,
  $a$    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
  ),$a$,
  $b$    left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = nullif(btrim(ln.codigo_producto), '')
    left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = nullif(btrim(ln.codigo_producto), '')
     and f.jor >= v.desde and (v.hasta is null or f.jor <= v.hasta)   -- 352
  ),$b$,
  $a$           coalesce(bool_or(l.categoria = 'menu_especial'), false) as menu,
$a$,
  $b$           coalesce(bool_or(l.categoria = 'menu_especial'), false) as menu,
           coalesce(bool_or(l.incluido), false) as incluido,   -- 352
$b$,
  $a$lt.neta end) = 0 then 'regalia'$a$,
  $b$lt.neta end) = 0 then case when coalesce(lt.incluido, false) then 'menu' else 'regalia' end   -- 352$b$);

select pg_temp.editar352('public.pos_ventas_productos(text,date,date)',
  $a$(tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia
$a$,
  $b$(tk.fecha_registra at time zone 'America/Costa_Rica')::date as dia,
           public._pos_jornada(tk.fecha_registra) as jor   -- 352: para las vigencias (el día del reporte no cambia)
$b$,
  $a$           floor(coalesce(ln.monto, 0) * 100 + 0.5)     as monto_cts   -- céntimos enteros, como la 190
    from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
$a$,
  $b$           floor(coalesce(ln.monto, 0) * 100 + 0.5)     as monto_cts,  -- céntimos enteros, como la 190
           v.desde as vig, v.categoria as vig_cat                      -- 352: código reutilizado (null = sin vigencias)
    from t join public.pos_ndf_ticket_lines ln on ln.ticket_id = t.id
    left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = nullif(btrim(ln.codigo_producto), '')
     and t.jor >= v.desde and (v.hasta is null or t.jor <= v.hasta)
$b$,
  $a$    select l.codigo, max(l.nombre) as nombre, l.familia, l.canal,
$a$,
  $b$    select l.codigo, max(l.nombre) as nombre, l.familia, l.canal, l.vig, l.vig_cat,
$b$,
  $a$upper(coalesce(l.nombre, '')) end, l.familia, l.canal
$a$,
  $b$upper(coalesce(l.nombre, '')) end, l.familia, l.canal, l.vig, l.vig_cat
$b$,
  $a$pr0.familia, f.categoria, a.categoria)$a$,
  $b$pr0.familia, f.categoria, coalesce(pr0.vig_cat, a.categoria))$b$,
  $a$l.codigo, l.familia, l.canal,
           sum(l.unidades) as unidades, sum(l.monto_cts) as monto_cts
    from l group by 1, 2, 3, 4
$a$,
  $b$l.codigo, l.familia, l.canal, l.vig_cat,
           sum(l.unidades) as unidades, sum(l.monto_cts) as monto_cts
    from l group by 1, 2, 3, 4, 5
$b$,
  $a$ms0.familia, f.categoria, a.categoria)$a$,
  $b$ms0.familia, f.categoria, coalesce(ms0.vig_cat, a.categoria))$b$,
  $a$           public.pos_categoria_efectiva(p.familia, f.categoria, a.categoria) as categoria
$a$,
  $b$           public.pos_categoria_efectiva(p.familia, f.categoria, coalesce(v.categoria, a.categoria)) as categoria
$b$,
  $a$    left join public.pos_familias f on f.local = p.local and f.familia = p.familia
    where p.local = p_local
$a$,
  $b$    left join public.pos_familias f on f.local = p.local and f.familia = p.familia
    -- 352: la categoría del código al cierre del período (o la de hoy, si el período sigue)
    left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = p.codigo
     and least(p_hasta, public._pos_jornada(now())) >= v.desde and (v.hasta is null or least(p_hasta, public._pos_jornada(now())) <= v.hasta)
    where p.local = p_local
$b$,
  $a$pr.categoria, pr.unidades_cero)
$a$,
  $b$pr.categoria, pr.unidades_cero)
                           -- 352: solo en un código reutilizado, al final: desde cuándo vale (una fila por vigencia)
                           || case when pr.vig is null then '[]'::jsonb else jsonb_build_array(pr.vig) end
$b$,
  $a$order by pr.codigo nulls last, pr.nombre, pr.familia, pr.canal)$a$,
  $b$order by pr.codigo nulls last, pr.nombre, pr.familia, pr.canal, pr.vig)$b$);

select pg_temp.editar352('public.pos_catalogo_productos(text)',
  $a$public.pos_categoria_efectiva(p.familia, f.categoria, a.categoria), a.categoria,
$a$,
  $b$public.pos_categoria_efectiva(p.familia, f.categoria, coalesce(v.categoria, a.categoria)),
                             coalesce(v.categoria, a.categoria),   -- 352: la de la vigencia de hoy, si el código se reutilizó
$b$,
  $a$                           left join public.pos_familias f on f.local = p.local and f.familia = p.familia
$a$,
  $b$                           left join public.pos_familias f on f.local = p.local and f.familia = p.familia
                           left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = p.codigo
     and public._pos_jornada(now()) >= v.desde and (v.hasta is null or public._pos_jornada(now()) <= v.hasta)
$b$);

select pg_temp.editar352('public.pos_producto_ajuste_guardar(text,text,integer,text,text)',
  $a$  v_cat_fam text;
$a$,
  $b$  v_cat_fam text;
  v_cat_aj  text := p_categoria;   -- 352: la que va a pos_producto_ajustes
  v_vig     public.pos_producto_vigencias%rowtype;
$b$,
  $a$  if p_rinde = 1 and p_categoria is null and p_clase_mix is null then
$a$,
  $b$  -- 352: en un código reutilizado la categoría se cambia en la vigencia de HOY; la de antes (ajustes) no se toca, así las
  -- ventas viejas se siguen leyendo igual. «De su familia» = la de la familia.
  select v.* into v_vig from public.pos_producto_vigencias v
   where v.local = p_local and v.codigo = v_cod and v.categoria is not null
     and public._pos_jornada(now()) >= v.desde and (v.hasta is null or public._pos_jornada(now()) <= v.hasta);
  if found then
    v_cat_aj := (select a.categoria from public.pos_producto_ajustes a where a.local = p_local and a.codigo = v_cod);
    update public.pos_producto_vigencias v
       set categoria = coalesce(p_categoria, case when v_cat_fam in ('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros')
                                                  then v_cat_fam end, v.categoria)
     where v.local = p_local and v.codigo = v_cod and v.desde = v_vig.desde;
  end if;

  if p_rinde = 1 and v_cat_aj is null and p_clase_mix is null then
$b$,
  $a$values (p_local, v_cod, p_rinde, p_categoria, p_clase_mix, auth.uid())$a$,
  $b$values (p_local, v_cod, p_rinde, v_cat_aj, p_clase_mix, auth.uid())$b$);

select pg_temp.editar352('public.pos_catalogo_absorber(uuid[])',
  $a$begin
  with n as (
$a$,
  $b$begin
  -- 352: una factura vieja que se reenvía llega con el nombre de HOY del código. Se le devuelve el de su vigencia, solo si
  -- el que trae es de después (una vigencia posterior o el vigente del catálogo): un nombre viejo distinto no se pisa.
  update public.pos_ndf_ticket_lines l set nombre = v.nombre
    from public.pos_ndf_tickets t, public.pos_producto_vigencias v
   where t.id = any (p_ticket_ids) and l.ticket_id = t.id
     and v.local = t.local and v.codigo = btrim(l.codigo_producto) and v.hasta is not null
     and public._pos_jornada(t.fecha_registra) between v.desde and v.hasta
     and l.nombre is distinct from v.nombre
     and (exists (select 1 from public.pos_producto_vigencias s
                   where s.local = v.local and s.codigo = v.codigo and s.desde > v.hasta and s.nombre = btrim(l.nombre))
          or exists (select 1 from public.pos_productos p
                      where p.local = v.local and p.codigo = v.codigo and p.visto_hasta > v.hasta and p.nombre = btrim(l.nombre)));

  with n as (
$b$);

select pg_temp.editar352('public.club_excepciones__nucleo(date,date,text,text)',
  $a$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))),
$a$,
  $b$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))
                 and not exists (select 1 from public.pos_producto_vigencias vg   -- 352: parte del menú, no es cortesía
                                  where vg.local = p_location and vg.codigo = btrim(ln.codigo_producto) and vg.tipo = 'incluido'
                                    and public._pos_jornada(t.f) >= vg.desde and (vg.hasta is null or public._pos_jornada(t.f) <= vg.hasta))),
$b$,
  $a$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos)))
$a$,
  $b$and not (coalesce(ln.codigo_producto, '') = any(v_cfg.articulos_cero_permitidos))
                 and not exists (select 1 from public.pos_producto_vigencias vg   -- 352: parte del menú, no es cortesía
                                  where vg.local = p_location and vg.codigo = btrim(ln.codigo_producto) and vg.tipo = 'incluido'
                                    and public._pos_jornada(t.f) >= vg.desde and (vg.hasta is null or public._pos_jornada(t.f) <= vg.hasta)))
$b$);

-- ── 3. El bloque del tasting (solo lectura) ──────────────────────────────────────────────────────────────────────
create function public.pos_ventas_tasting(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol   public.user_role := public.get_my_role();
  v_desde date;
  v_out   jsonb;
begin
  -- Los permisos de `pos_ventas_mix`, letra por letra.
  if v_rol is null or v_rol not in ('owner', 'manager', 'contador') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_local is null or p_desde is null or p_hasta is null or p_hasta < p_desde then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;
  if p_hasta - p_desde > 400 then
    raise exception 'El rango no puede pasar de 401 días' using errcode = '22023';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local(p_local) then
    raise exception 'No autorizado para este local' using errcode = '42501';
  end if;

  -- Sin tasting en esas fechas no se lee ninguna factura.
  select min(v.desde) into v_desde
    from public.pos_producto_vigencias v
   where v.local = p_local and v.tipo = 'tasting' and v.desde <= p_hasta and (v.hasta is null or v.hasta >= p_desde);
  if v_desde is null then
    return jsonb_build_object('hay', false);
  end if;
  v_desde := greatest(p_desde, v_desde);

  with w as materialized (
    select tk.id, tk.numero_factura, coalesce(tk.mesa_factura, tk.mesa) as mesa, coalesce(tk.area_factura, tk.area) as area,
           tk.canal, tk.fecha_registra, tk.fecha_cierra, tk.pax, tk.pax_articulo, tk.pax_nativo, coalesce(nullif(btrim(tk.cajero_login), ''), '(sin cajero)') as caja,
           public._pos_jornada(tk.fecha_registra) as jor
      from public.pos_ndf_tickets tk
     where tk.local = p_local and tk.estado = 'C'
       and tk.fecha_registra >= ((v_desde - 1)::timestamp at time zone 'America/Costa_Rica')
       and tk.fecha_registra <  ((p_hasta + 2)::timestamp at time zone 'America/Costa_Rica')
  ),
  j as (
    -- La jornada es la del LOTE de cierre (caja, cierre): la de su primera factura. Con el lote abierto, la de la factura.
    select w.*, case when w.fecha_cierra is null then w.jor
                     else public._pos_jornada(min(w.fecha_registra) over (partition by w.caja, w.fecha_cierra)) end as jornada
      from w
  ),
  f as materialized (select * from j where j.jornada between v_desde and p_hasta),
  l as materialized (
    select f.id, f.jornada, f.fecha_registra, f.numero_factura, f.mesa, f.area, f.canal, coalesce(f.pax_nativo, 0) as nativo,
           case when coalesce(f.pax_articulo, 0) > 0 then f.pax_articulo else coalesce(f.pax, 0) end as guardadas,
           btrim(ln.codigo_producto) as codigo, coalesce(ln.cantidad, 0) as cantidad, coalesce(ln.monto, 0) as monto,
           ln.familia is null or ln.familia not in (6, 17, 20) as es_venta, v.tipo,
           public.pos_categoria_efectiva(ln.familia, fa.categoria, coalesce(v.categoria, a.categoria)) as categoria
      from f
      join public.pos_ndf_ticket_lines ln on ln.ticket_id = f.id
      left join public.pos_familias fa on fa.local = p_local and fa.familia = ln.familia
      left join public.pos_producto_ajustes a on a.local = p_local and a.codigo = btrim(ln.codigo_producto)
      left join public.pos_producto_vigencias v on v.local = p_local and v.codigo = btrim(ln.codigo_producto)
       and f.jor >= v.desde and (v.hasta is null or f.jor <= v.hasta)
  ),
  -- De acá para abajo no se vuelve a unir nada: uniendo estas listas entre sí, el planificador las estima en una fila y un
  -- año tardaba 20 s (P2).
  t as (
    select l.id, l.jornada, l.fecha_registra, l.numero_factura, l.mesa, l.canal, l.guardadas,
           public._pos_area_norm(l.area) as ar, public._pos_mesa_norm(l.mesa) as me,   -- como el cruce de descuentos (284)
           greatest(floor(coalesce(sum(l.cantidad) filter (where l.tipo = 'tasting'), 0) + 0.5), 0)::int as tasting,
           greatest(floor(coalesce(sum(l.cantidad * case l.codigo when '677' then 1 when '678' then 2 end), 0) + 0.5), l.nativo, 0)::int as cargado,
           coalesce(bool_or(l.tipo is null and l.monto > 0 and l.categoria in ('comida', 'bebida')), false) as carta,
           coalesce(sum(floor(l.monto * 100 + 0.5)) filter (where l.es_venta), 0) as neta_cts,
           coalesce(sum(floor(l.monto * 100 + 0.5)) filter (where l.tipo = 'tasting'), 0) as neta_tasting_cts
      from l group by l.id, l.jornada, l.fecha_registra, l.numero_factura, l.mesa, l.area, l.canal, l.guardadas, l.nativo
  ),
  d as (
    -- Cuenta dividida: otra cuenta cerrada de la misma mesa, a menos de 30 minutos, tiene PAX. Las personas pueden estar
    -- contadas dos veces; acá solo se avisa. Sin mesa no se puede comparar.
    select t.*, t.me is not null and count(*) filter (where t.cargado > 0) over (
             partition by t.jornada, t.ar, t.me order by t.fecha_registra
             range between interval '29 minutes 59.999999 seconds' preceding and interval '29 minutes 59.999999 seconds' following
             exclude current row) > 0 as dividida
      from t
  ),
  m as (
    select d.jornada, d.numero_factura, d.mesa, d.canal, d.tasting, d.neta_cts, d.neta_tasting_cts, d.cargado,
           greatest(d.guardadas, d.tasting) as personas,
           array_remove(array[
             case when d.cargado = 0 and d.carta then 'sin_pax_con_carta' end,
             case when d.tasting % 2 = 1 then 'impar' end,
             case when d.cargado > 0 and d.tasting > d.cargado then 'mas_tasting_que_pax' end,
             case when d.dividida then 'cuenta_dividida' end], null) as motivos
      from d
     where d.tasting > 0
  )
  select jsonb_build_object(
    'hay',              count(*) > 0,
    'mesas',            count(*),
    'tasting',          coalesce(sum(m.tasting), 0),
    'menus',            coalesce(sum(m.tasting), 0) / 2.0,
    'personas',         coalesce(sum(m.personas), 0),
    'neta_cts',         coalesce(sum(m.neta_cts), 0),          -- toda la mesa, con lo que pidió de carta
    'neta_tasting_cts', coalesce(sum(m.neta_tasting_cts), 0),  -- solo el tasting
    -- [código, nombre, unidades] de lo incluido, en todas las facturas de esas jornadas (también una cuenta dividida)
    'incluidos', coalesce((select jsonb_agg(jsonb_build_array(i.codigo, i.nombre, i.unidades) order by i.nombre, i.codigo)
                             from (select v.codigo, v.nombre,
                                          coalesce((select sum(l.cantidad) from l where l.codigo = v.codigo and l.tipo = 'incluido'), 0) as unidades
                                     from public.pos_producto_vigencias v
                                    where v.local = p_local and v.tipo = 'incluido' and v.desde <= p_hasta
                                      and (v.hasta is null or v.hasta >= v_desde)) i), '[]'::jsonb),
    'revisar', coalesce(jsonb_agg(jsonb_build_object('jornada', m.jornada, 'factura', m.numero_factura, 'mesa', m.mesa,
                          'canal', m.canal, 'tasting', m.tasting, 'pax', m.cargado, 'personas', m.personas, 'motivos', to_jsonb(m.motivos))
                          order by m.jornada, m.numero_factura) filter (where cardinality(m.motivos) > 0), '[]'::jsonb)
  ) into v_out from m;
  return v_out;
end;
$function$;
revoke all on function public.pos_ventas_tasting(text, date, date) from public, anon;
grant execute on function public.pos_ventas_tasting(text, date, date) to authenticated;
comment on function public.pos_ventas_tasting(text, date, date) is
  'Mig 352. Mesas con tasting, por jornada del lote de cierre y de todos los canales: menús (unidades / 2), personas (el mayor entre PAX y tasting), venta neta de la mesa y del tasting, lo incluido a ₡0 y las mesas a revisar (sin PAX con carta, tasting impar, más tasting que PAX, cuenta dividida). Sin medios de pago. Owner/manager/contador; manager solo sus locales. Hasta 401 días.';

-- ── 4. Verificación ───────────────────────────────────────────────────────────────────────────────────────────────
do $despues352$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public._pos_mix_facturas(text,date,date)', '144f3cfaf6beb84885b0c15d26cf2812'),
      ('public.pos_ventas_productos(text,date,date)', '8ce5946e9a92a7879aebc227f4fa7291'),
      ('public.pos_catalogo_productos(text)', '8cba571e83c4358c527a16b32a439d97'),
      ('public.pos_producto_ajuste_guardar(text,text,integer,text,text)', 'aab34bdf707db2bae36d7eeabb1064b5'),
      ('public.pos_catalogo_absorber(uuid[])', 'a4b13328ff0c00c77b17020eb6a5532f'),
      ('public.club_excepciones__nucleo(date,date,text,text)', '3282c2867e65a72ed48ecbe29912fd46')
    ) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '352: no quedaron como se esperaba: %. Se para sin tocar nada', v;
  end if;
  if has_function_privilege('authenticated', 'public._pos_mix_facturas(text,date,date)', 'execute')
     or has_function_privilege('authenticated', 'public.pos_catalogo_absorber(uuid[])', 'execute')
     or has_function_privilege('authenticated', 'public.club_excepciones__nucleo(date,date,text,text)', 'execute')
     or has_function_privilege('anon', 'public.pos_ventas_tasting(text,date,date)', 'execute')
     or has_table_privilege('authenticated', 'public.pos_producto_vigencias', 'select') then
    raise exception '352: quedó un permiso de más: se para sin tocar nada';
  end if;
end $despues352$;

commit;
