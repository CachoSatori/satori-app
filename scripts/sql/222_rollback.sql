-- 222_rollback · saca la 222 (contenido por unidad): vuelve inv_costos e inv_producto_crear (6 argumentos) a los cuerpos de la
-- 208 tal cual, borra las funciones nuevas, la bitácora y las cinco columnas de inv_productos, y la fila 222 del ledger.
-- Una transacción. No hay nada que «devolver» en stock ni en costos: la 222 no los cambió.
-- ANTES de correrla, si la bitácora tiene filas o hay contenidos cargados por personas, EXPORTALOS (son decisiones del
-- dueño, del contador o del manager): PASE-222 §7 tiene la consulta. Después, en la misma sesión:
--   set satori.rollback_222_exportado = 'si';
-- Sin esa marca, con datos cargados, se para sin tocar nada.
-- Si se corre en prod, en el mismo momento sale el .sql de main (regla 10 / satori-migraciones-y-prod §6).
begin;
do $guarda222rb$
begin
  if to_regclass('public.inv_producto_contenido_bitacora') is null
     or to_regprocedure('public.inv_producto_crear(text,text,text,text,text,text,text,numeric,text)') is null then
    raise exception '222_rollback: la 222 no está (falta la bitácora o inv_producto_crear con contenido): no se toca nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_costos(text)'::regprocedure)
       is distinct from 'da7d8e497ceddaad78d230dfb48d5484'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
          where p.oid = 'public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure) is distinct from '7ccee39ebe3bf25e84ee75a9ce52d8d8' then
    raise exception '222_rollback: los cuerpos vivos no son los de la 222 (¿otra migración los cambió después?): no se toca nada';
  end if;
  if (exists (select 1 from public.inv_producto_contenido_bitacora)
      or exists (select 1 from public.inv_productos where contenido_origen is distinct from 'medida' and contenido_origen is not null))
     and current_setting('satori.rollback_222_exportado', true) is distinct from 'si' then
    raise exception '222_rollback: hay contenidos o filas de bitácora cargados por personas: exportalos (PASE-222 §7) y marcá satori.rollback_222_exportado = si';
  end if;
end
$guarda222rb$;
create or replace function public.inv_costos(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_res jsonb;
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local ven costos' using errcode = '42501';
  end if;
  with p as (
    select x.* from public.inv_productos x
     where (p_local is null or x.location_id = p_local) and public._fe_puede_local(x.location_id)
  ), ult as (
    select distinct on (m.producto_id) m.producto_id, m.costo_crc, m.fecha, m.proveedor_nombre
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.tipo = 'compra' and m.estado = 'vigente'
     order by m.producto_id, m.fecha desc, m.creado_en desc, m.id desc
  ), prom as (
    select m.producto_id, round(sum(m.cantidad * m.costo_crc) / sum(m.cantidad), 6) as promedio, count(*) as n
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.tipo = 'compra' and m.estado = 'vigente' and m.fecha > v_hoy - 90
     group by m.producto_id
  ), c30 as (
    select m.producto_id, sum(m.cantidad) as cantidad
      from public.inv_movimientos m join p on p.id = m.producto_id
     where m.estado = 'vigente' and m.fecha > v_hoy - 30
     group by m.producto_id
  ), filas as (
    select p.*, u.costo_crc as ultimo, u.fecha as ultimo_fecha, u.proveedor_nombre as ultimo_proveedor, pr.promedio, pr.n,
           c30.cantidad as cantidad_30d,
           coalesce(pr.promedio, u.costo_crc, p.costo_manual) as referencia,
           case when pr.promedio is not null then 'promedio_90' when u.costo_crc is not null then 'ultimo'
                when p.costo_manual is not null then 'manual' end as fuente
      from p left join ult u on u.producto_id = p.id left join prom pr on pr.producto_id = p.id left join c30 on c30.producto_id = p.id
  )
  select jsonb_build_object('hoy', v_hoy, 'rol', v_rol, 'productos', coalesce(jsonb_agg(jsonb_build_object(
           'id', f.id, 'location_id', f.location_id, 'nombre', f.nombre, 'unidad', f.unidad, 'area', f.area,
           'categoria', f.categoria, 'cuenta_pl', f.cuenta_pl, 'activo', f.activo, 'costo_manual', f.costo_manual,
           'ultimo', f.ultimo, 'ultimo_fecha', f.ultimo_fecha, 'ultimo_proveedor', f.ultimo_proveedor,
           'promedio_90', f.promedio, 'compras_90', coalesce(f.n, 0), 'cantidad_30d', coalesce(f.cantidad_30d, 0),
           'referencia', f.referencia, 'fuente', f.fuente, 'sin_precio', f.referencia is null)
           order by f.location_id, lower(f.nombre), f.id), '[]'::jsonb))
    into v_res
    from filas f;
  return v_res;
end;
$function$;
revoke all on function public.inv_costos(text) from public, anon, authenticated;
grant execute on function public.inv_costos(text) to authenticated;

create or replace function public.inv_producto_crear(p_local text, p_nombre text, p_unidad text, p_area text, p_categoria text, p_cuenta text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol    text := public._fe_rol_compras();
  v_nombre text := nullif(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'), '');
  v_id     uuid;
begin
  if v_rol is null or not public._fe_puede_local(p_local) then
    raise exception 'Solo owner, contador y el manager de ese local crean productos' using errcode = '42501';
  end if;
  if not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'inv_producto_crear: no existe ese local' using errcode = '22023';
  end if;
  if v_nombre is null or length(v_nombre) < 2 then
    raise exception 'Falta el nombre del producto' using errcode = '22023';
  end if;
  if p_unidad is null or p_unidad not in ('g', 'ud', 'botella', 'paquete', 'litro', 'galon', 'cubeta', 'orden') then
    raise exception 'Sin unidad (de la lista) no se crea el producto' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina', 'sushi', 'salon', 'general') then
    raise exception 'Falta el área del producto' using errcode = '22023';
  end if;
  if p_categoria is null or p_categoria not in ('alimentos', 'licores', 'cervezas', 'vinos', 'bebidas_sin_alcohol', 'insumos') then
    raise exception 'Falta la categoría del producto' using errcode = '22023';
  end if;
  if p_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = p_cuenta and c.activo) then
    raise exception 'Sin cuenta (de la lista) no se crea el producto' using errcode = '22023';
  end if;
  if exists (select 1 from public.inv_productos p where p.location_id = p_local and lower(btrim(p.nombre)) = lower(v_nombre)) then
    raise exception 'Ya hay un producto con ese nombre en este local' using errcode = '22023';
  end if;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  values (p_local, v_nombre, p_unidad, p_area, p_categoria, p_cuenta, auth.uid(), v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'creado', 'id', v_id);
end;
$function$;
revoke all on function public.inv_producto_crear(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.inv_producto_crear(text, text, text, text, text, text) to authenticated;

drop function public.inv_producto_crear(text, text, text, text, text, text, text, numeric, text);
drop function public.inv_asociar_igual_registrar(text, uuid, text);
drop function public.inv_contenido_pendientes(text);
drop function public.inv_producto_contenido(uuid, text, numeric, text, text);
drop table public.inv_producto_contenido_bitacora;
drop function public._inv_contenido_bitacora_inmutable();
alter table public.inv_productos
  drop constraint inv_productos_unidad_base_chk,
  drop constraint inv_productos_contenido_rango_chk,
  drop constraint inv_productos_contenido_origen_chk,
  drop constraint inv_productos_contenido_par_chk,
  drop constraint inv_productos_contenido_medida_chk,
  drop constraint inv_productos_ud_uno_chk,
  drop constraint inv_productos_ud_entero_chk;
alter table public.inv_productos
  drop column unidad_base, drop column contenido_base, drop column contenido_origen, drop column contenido_por, drop column contenido_en;
drop function public._inv_costo_base(numeric, numeric);
drop function public._inv_base_de_unidad(text);
delete from supabase_migrations.schema_migrations where version = '222';
do $fin222rb$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.inv_costos(text)'::regprocedure)
       is distinct from 'ae342eb13165ff076b7784154e710575'
     or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
          where p.oid = 'public.inv_producto_crear(text,text,text,text,text,text)'::regprocedure) is distinct from 'e5a39a024579a9eb60fdbc300a591c4e'
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_productos'
                 and column_name in ('unidad_base', 'contenido_base', 'contenido_origen', 'contenido_por', 'contenido_en')) then
    raise exception '222_rollback: no quedó como la 208: se para';
  end if;
end
$fin222rb$;
commit;
