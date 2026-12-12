-- 255_rollback · Vuelta atrás de la 255 (mix y tapas por persona). Deja las tres funciones reemplazadas como estaban
-- (198 y 194, letra por letra: el md5 de prod del 11-dic) y saca lo nuevo. Se pierde la clase de mix cargada (es
-- configuración, no venta). Antes de correrlo en prod: firma del dueño y, en el mismo momento, un revert del CÓDIGO de
-- la app (pantallas que leen la 255). El .sql de la 255 se queda en main y su fila del ledger también: este script no
-- toca el ledger y Branching no la vuelve a aplicar (regla 10, R14). No toca ventas ni caja.
begin;

do $guarda255r$
begin
  if to_regprocedure('public.pos_ventas_mix(text,date,date)') is null
     or to_regprocedure('public.pos_producto_ajuste_guardar(text,text,integer,text,text)') is null then
    raise exception '255 rollback: la 255 no está aplicada: se para sin tocar nada';
  end if;
end
$guarda255r$;

-- 1. Las tres reemplazadas, como en la 194 y la 198.
create or replace function public.pos_mi_rendimiento_equipo(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  k_min constant integer := 4;
  v_yo text[];
  v_gerencia boolean;
  v_out jsonb;
begin
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then
    raise exception 'rango inválido (máximo 401 días)' using errcode = '22023';
  end if;
  v_yo := public.pos_rend_yo(p_local);
  v_gerencia := public.get_my_role() in ('owner', 'contador', 'manager');

  with
  base as materialized (select * from public.pos_rend_base(p_local, p_desde, p_hasta)),
  adj as (
    select p.clave, sum(p.q * coalesce(nullif(pm.multiplicador, 0), 1)) as q
    from public.pos_rend_productos(p_local, p_desde, p_hasta) p
    join public.product_map pm on pm.nombre = p.prod and pm.tipo = 'bebida'
    group by p.clave
  ),
  por as materialized (
    select b.clave, count(*)::int as dias, sum(b.total) as total, sum(b.total - b.delivery) as salon,
           sum(b.pax) as pax, sum(b.icom) as icom, sum(b.ibeb) as ibeb
    from base b where b.es_mesero group by b.clave
  ),
  rp as materialized (
    select por.*, case when coalesce(adj.q, 0) <> 0 then adj.q else por.ibeb end as ibeb_adj,
           por.clave = any (v_yo) as soy
    from por left join adj on adj.clave = por.clave
  ),
  pers as materialized (   -- una fila por persona con venta: NUNCA sale de la función como fila
    select soy, total,
           case when pax > 0 then salon / pax end as prom_pax,
           case when pax > 0 then ibeb_adj / pax end as beb_pax,
           case when pax > 0 then icom / pax end as comida_pax,
           case when icom + ibeb_adj > 0 then total / (icom + ibeb_adj) end as prom_ticket,
           case when dias > 0 then pax / dias end as pax_dia
    from rp where total > 0
  ),
  yo as (   -- mis indicadores (pueden ser varias claves si tengo alias: se suman)
    select sum(total) as total,
           case when sum(pax) > 0 then sum(salon) / sum(pax) end as prom_pax,
           case when sum(pax) > 0 then sum(ibeb_adj) / sum(pax) end as beb_pax,
           case when sum(pax) > 0 then sum(icom) / sum(pax) end as comida_pax,
           case when sum(icom + ibeb_adj) > 0 then sum(total) / sum(icom + ibeb_adj) end as prom_ticket,
           case when sum(dias) > 0 then sum(pax) / sum(dias) end as pax_dia
    from rp where soy and total > 0
  ),
  cuenta as (select count(*)::int as n, bool_or(soy) as soy from pers),
  gen as (
    select coalesce(sum(total) filter (where es_mesero), 0) as total,
           coalesce(sum(total - delivery), 0) as salon_todo,
           coalesce(sum(pax), 0) as pax,
           coalesce(sum(pax) filter (where es_mesero), 0) as pax_sal,
           coalesce(sum(icom) filter (where es_mesero), 0) as icom,
           coalesce(sum(ibeb) filter (where es_mesero), 0) as ibeb
    from base
  ),
  -- La misma ventana corrida 364 días (52 semanas: mismo día de semana), solo para las proporciones del local.
  gen_ap as (
    select count(*) as filas,
           coalesce(sum(total) filter (where es_mesero), 0) as total,
           coalesce(sum(total - delivery), 0) as salon_todo,
           coalesce(sum(pax), 0) as pax,
           coalesce(sum(pax) filter (where es_mesero), 0) as pax_sal,
           coalesce(sum(icom) filter (where es_mesero), 0) as icom,
           coalesce(sum(ibeb) filter (where es_mesero), 0) as ibeb
    from public.pos_rend_base(p_local, p_desde - 364, p_hasta - 364)
  ),
  tips as (
    select coalesce(sum(coalesce(e.tip_amount_crc, 0) + coalesce(e.tip_amount_usd, 0) * coalesce(s.exchange_rate, 0)), 0) as gen
    from public.tip_sessions s join public.tip_entries e on e.session_id = s.id
    where s.status = 'closed' and s.location_id = p_local and s.session_date between p_desde and p_hasta
  ),
  dow as (
    select extract(dow from b.dia)::int as dow,
           count(distinct b.clave) filter (where b.es_mesero and b.total > 0) as personas,
           sum(b.total - b.delivery) as salon_todo, sum(b.pax) as pax
    from base b group by 1
  ),
  pos as (   -- mi posición en cada indicador (1 = el mejor); null si no tengo el dato
    select
      case when y.prom_pax    is not null then 1 + (select count(*) from pers p where not p.soy and p.prom_pax    > y.prom_pax)    end as prom_pax,
      case when y.beb_pax     is not null then 1 + (select count(*) from pers p where not p.soy and p.beb_pax     > y.beb_pax)     end as beb_pax,
      case when y.comida_pax  is not null then 1 + (select count(*) from pers p where not p.soy and p.comida_pax  > y.comida_pax)  end as comida_pax,
      case when y.prom_ticket is not null then 1 + (select count(*) from pers p where not p.soy and p.prom_ticket > y.prom_ticket) end as prom_ticket,
      case when y.pax_dia     is not null then 1 + (select count(*) from pers p where not p.soy and p.pax_dia     > y.pax_dia)     end as pax_dia,
      case when y.total       is not null then 1 + (select count(*) from pers p where not p.soy and p.total       > y.total)       end as ventas
    from yo y
  )
  select case
    when not v_gerencia and not coalesce(c.soy, false) then
      jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'k_min', k_min, 'yo', false, 'personas', null,
                         'motivo', 'sin_ventas')
    else jsonb_build_object(
      'desde', p_desde, 'hasta', p_hasta, 'k_min', k_min,
      'yo', coalesce(c.soy, false),
      -- Cuántas personas: solo con K o más (con menos, el número solo ayudaría a despejar a alguien).
      'personas', case when c.n >= k_min then c.n end,
      'motivo', case when c.n < k_min then 'grupo_chico' end,
      -- Posición y equipo (mediana/promedio): SOLO con K o más personas (decisión del dueño 18-nov 13:58, opción C).
      'ranking', case when coalesce(c.soy, false) and c.n >= k_min then
          jsonb_build_object('posicion', (select ventas from pos), 'de', c.n) end,
      -- Proporciones del local: SIEMPRE (sin plata total, sin posición).
      'general', (
          select jsonb_build_object(
            'prom_pax',    case when g.pax > 0 then round(g.salon_todo / g.pax, -2) end,
            'comida_pax',  case when g.pax > 0 then round(g.icom / g.pax, 2) end,
            'beb_pax',     case when g.pax_sal > 0 then round(g.ibeb / g.pax_sal, 2) end,
            'prom_ticket', case when g.icom + g.ibeb > 0 then round(g.total / (g.icom + g.ibeb), -2) end)
          from gen g),
      -- Las mismas proporciones, misma ventana del año pasado (−364 días). `general` null = sin datos del año pasado.
      'anio_pasado', (
          select jsonb_build_object(
            'desde', p_desde - 364, 'hasta', p_hasta - 364,
            'general', case when g.filas > 0 then jsonb_build_object(
              'prom_pax',    case when g.pax > 0 then round(g.salon_todo / g.pax, -2) end,
              'comida_pax',  case when g.pax > 0 then round(g.icom / g.pax, 2) end,
              'beb_pax',     case when g.pax_sal > 0 then round(g.ibeb / g.pax_sal, 2) end,
              'prom_ticket', case when g.icom + g.ibeb > 0 then round(g.total / (g.icom + g.ibeb), -2) end) end)
          from gen_ap g),
      'equipo', case when c.n >= k_min then (
          select jsonb_build_object(
            'de', c.n,
            'mediana', jsonb_build_object(
               'prom_pax',    round((percentile_cont(0.5) within group (order by p.prom_pax))::numeric, -2),
               'beb_pax',     round((percentile_cont(0.5) within group (order by p.beb_pax))::numeric, 2),
               'comida_pax',  round((percentile_cont(0.5) within group (order by p.comida_pax))::numeric, 2),
               'prom_ticket', round((percentile_cont(0.5) within group (order by p.prom_ticket))::numeric, -2),
               'pax_dia',     round((percentile_cont(0.5) within group (order by p.pax_dia))::numeric, 1)),
            'promedio', jsonb_build_object(
               'prom_pax',    round(avg(p.prom_pax), -2),
               'beb_pax',     round(avg(p.beb_pax), 2),
               'comida_pax',  round(avg(p.comida_pax), 2),
               'prom_ticket', round(avg(p.prom_ticket), -2),
               'pax_dia',     round(avg(p.pax_dia), 1)),
            'mi_posicion', case when coalesce(c.soy, false) then (select to_jsonb(pos) from pos) end)
          from pers p) end,
      'por_dow', (select coalesce(jsonb_agg(jsonb_build_object('dow', d.dow,
                     'prom_pax', case when d.pax > 0 then round(d.salon_todo / d.pax, -2) end)
                     order by d.dow), '[]'::jsonb) from dow d),
      -- ICP del equipo: SIEMPRE (decisión del dueño 18-nov 15:03, «B»), es una proporción del local.
      'icp_equipo', (select case when g.total > 0 then round(t.gen / g.total * 100, 1) end from gen g, tips t))
    end
  into v_out
  from cuenta c;
  return v_out;
end
$$;

comment on function public.pos_mi_rendimiento_equipo(text, date, date) is
  'Mig 194. Agregados del equipo para Mi Rendimiento (posición, general, mediana/promedio por persona, Prom/PAX por día de semana, ICP del equipo). Sin filas ni montos de otras personas. Siempre: proporciones del local, año pasado, Prom/PAX por día e ICP del equipo; con menos de 4 personas, sin posición, sin cuántas son y sin promedio/mediana.';

create or replace function public.pos_catalogo_productos(p_local text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol public.user_role := public.get_my_role();
begin
  if v_rol is null or v_rol not in ('owner', 'manager', 'contador') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if p_local is null then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local(p_local) then
    raise exception 'No autorizado para este local' using errcode = '42501';
  end if;

  return jsonb_build_object(
    -- `categoria` = la que vale hoy; `categoria_propia` = la que cargó una persona (null = la de su familia).
    'productos', coalesce((select jsonb_agg(jsonb_build_array(p.codigo, p.nombre, p.familia,
                             public.pos_categoria_efectiva(p.familia, f.categoria, a.categoria), a.categoria,
                             coalesce(a.rinde_personas, 1), p.visto_desde, p.visto_hasta)
                           order by p.codigo)
                           from public.pos_productos p
                           left join public.pos_producto_ajustes a on a.local = p.local and a.codigo = p.codigo
                           left join public.pos_familias f on f.local = p.local and f.familia = p.familia
                           where p.local = p_local), '[]'::jsonb),
    'familias',  coalesce((select jsonb_agg(jsonb_build_array(f.familia, f.nombre, f.categoria, f.orden)
                           order by f.familia) from public.pos_familias f where f.local = p_local), '[]'::jsonb),
    -- Lo que una persona puede elegir, y las categorías que fija la familia: la pantalla no guarda otra copia.
    'categorias_editables', jsonb_build_array('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros'),
    'categorias_fijas',     jsonb_build_array('giftcard', 'pax', 'duenos', 'cortesia', 'personal', 'ingredientes')
  );
end;
$function$;


create or replace function public.pos_producto_ajuste_guardar(p_local text, p_codigo text, p_rinde integer, p_categoria text)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol     public.user_role := public.get_my_role();
  v_cod     text := nullif(btrim(p_codigo), '');
  v_fam     integer;
  v_cat_fam text;
begin
  if v_rol is null or v_rol not in ('owner', 'manager') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  if v_rol = 'manager' and not public.puede_ver_local(p_local) then
    raise exception 'No autorizado para este local' using errcode = '42501';
  end if;
  if p_local is null or v_cod is null or p_rinde is null or p_rinde < 1 or p_rinde > 20 then
    raise exception 'Parámetros inválidos' using errcode = '22023';
  end if;
  if p_categoria is not null
     and p_categoria not in ('comida', 'bebida', 'menu_especial', 'extras', 'merch', 'otros') then
    raise exception 'Categoría fuera de la lista' using errcode = '22023';
  end if;

  select p.familia, f.categoria into v_fam, v_cat_fam
  from public.pos_productos p
  left join public.pos_familias f on f.local = p.local and f.familia = p.familia
  where p.local = p_local and p.codigo = v_cod;
  if not found then
    raise exception 'Producto desconocido' using errcode = '22023';
  end if;
  -- Lo que no es venta (6, 17, 20) y las familias con cuenta propia no se recategorizan a mano.
  if p_categoria is not null and (v_fam in (6, 17, 20) or v_cat_fam in ('giftcard', 'pax', 'duenos')) then
    raise exception 'La categoría de este producto la fija su familia' using errcode = '22023';
  end if;

  if p_rinde = 1 and p_categoria is null then
    delete from public.pos_producto_ajustes a where a.local = p_local and a.codigo = v_cod;
  else
    insert into public.pos_producto_ajustes as a (local, codigo, rinde_personas, categoria, actualizado_por)
    values (p_local, v_cod, p_rinde, p_categoria, auth.uid())
    on conflict (local, codigo) do update set
      rinde_personas = excluded.rinde_personas, categoria = excluded.categoria,
      actualizado_en = now(), actualizado_por = excluded.actualizado_por;
  end if;
end;
$function$;

comment on function public.pos_producto_ajuste_guardar(text, text, integer, text) is
  'Mig 198. Guarda lo que una persona carga de un producto: «rinde» (1 a 20) y categoría (null = la de su familia; solo comida, bebida, menu_especial, extras, merch u otros). Todo por defecto = borra el ajuste. Owner; manager solo de sus locales. No cambia qué es venta neta.';

-- 2. Lo nuevo de la 255.
drop function public.pos_ventas_mix(text, date, date);
drop function public._pos_mix_tapas_equipo(text, date, date, text[], integer);
drop function public._pos_mix_facturas(text, date, date);
drop function public.pos_producto_ajuste_guardar(text, text, integer, text, text);

-- 3. Las columnas y el check de la 198 (las filas que existían SOLO por su clase se borran antes).
alter table public.pos_producto_ajustes drop constraint pos_producto_ajustes_algo_chk;
delete from public.pos_producto_ajustes a where a.rinde_personas = 1 and a.categoria is null;
alter table public.pos_producto_ajustes drop column clase_mix;
alter table public.pos_producto_ajustes add constraint pos_producto_ajustes_algo_chk
  check (rinde_personas > 1 or categoria is not null);
alter table public.pos_familias drop constraint pos_familias_clase_mix_no_venta_chk;
alter table public.pos_familias drop column clase_mix;

commit;
