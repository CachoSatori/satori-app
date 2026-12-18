-- 282 · Vuelta atrás de «la llave va por descripción cuando el código comercial es el CABYS».
-- 1. Las reglas que creó la 282 (inv_llave_282, resultado «nueva») que sigan vigentes quedan reemplazadas (registro).
-- 2. Por cada regla vieja con llave CABYS de la bitácora nace una COPIA vigente (mismo local, proveedor, llave,
--    artículo y factor, o cuenta; creada por quien creó la vieja), salvo que ya haya otra vigente con su llave o que el
--    artículo esté inactivo (NOTICE). NO se reactiva la fila vieja: sus compras quedaron «reemplazado · regla_nueva» y la
--    sincronización solo revive las «fuera»; con una regla nueva la sincronización hace lo de siempre: las compras de la
--    282 quedan «fuera» y nacen las iguales con la copia (mismo artículo, cantidad y costo). Las «se_queda» (la vieja
--    siguió vigente para las líneas de mismo código y otro CABYS) también se reemplazan por su copia: sus líneas que
--    pasaron a una regla nueva tienen la compra «reemplazado · regla_nueva» con el id de la vieja y no volverían.
-- 3. _inv_llave vuelve EXACTA a la de la 208 (md5 847949438b92561cd3292e7e1f3f4151); se sacan _inv_norm_llave e inv_llave_282.
-- Lo que alguien haya asociado DESPUÉS con una llave por descripción (p. ej. el script de vinos) queda como regla que ya
-- no resuelve nada: se avisa con NOTICE cuántas son; esas líneas vuelven a la copia de la regla vieja.
-- Con la 282 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
do $rb282$
declare v_n int := 0; v_no int := 0; v_huerf int; r record;
begin
  if to_regclass('public.inv_llave_282') is null then
    raise exception '282 rollback: no está la 282 (falta inv_llave_282): se para sin tocar nada';
  end if;
  lock table public.inv_linea_producto, public.fe_linea_cuenta in share row exclusive mode;
  -- 1. las nuevas de la 282
  update public.inv_linea_producto x set vigente = false, reemplazado_en = now()
   where x.vigente and x.id in (select b.regla_nueva from public.inv_llave_282 b where b.tabla = 'inv_linea_producto' and b.resultado = 'nueva');
  update public.fe_linea_cuenta x set vigente = false, reemplazado_en = now()
   where x.vigente and x.id in (select b.regla_nueva from public.inv_llave_282 b where b.tabla = 'fe_linea_cuenta' and b.resultado = 'nueva');
  -- 2. las «se_queda» que siguen vigentes se apagan (registro) para nacer como copia, igual que las demás
  update public.inv_linea_producto x set vigente = false, reemplazado_en = now()
   where x.vigente and x.id in (select b.regla_vieja from public.inv_llave_282 b where b.tabla = 'inv_linea_producto' and b.resultado = 'se_queda');
  update public.fe_linea_cuenta x set vigente = false, reemplazado_en = now()
   where x.vigente and x.id in (select b.regla_vieja from public.inv_llave_282 b where b.tabla = 'fe_linea_cuenta' and b.resultado = 'se_queda');
  -- copia vigente de cada vieja (si su llave está libre en las dos tablas)
  for r in
    select 'inv_linea_producto'::text as tabla, x.location_id, x.proveedor, x.llave, x.codigo_comercial, x.cabys, x.detalle_norm, x.unidad,
           x.producto_id, x.factor, null::text as cuenta_pl, x.creado_por, x.creado_rol
      from public.inv_linea_producto x
     where not x.vigente and x.id in (select b.regla_vieja from public.inv_llave_282 b where b.tabla = 'inv_linea_producto')
    union all
    select 'fe_linea_cuenta', x.location_id, x.proveedor, x.llave, x.codigo_comercial, x.cabys, x.detalle_norm, x.unidad,
           null, null, x.cuenta_pl, x.creado_por, x.creado_rol
      from public.fe_linea_cuenta x
     where not x.vigente and x.id in (select b.regla_vieja from public.inv_llave_282 b where b.tabla = 'fe_linea_cuenta')
  loop
    if exists (select 1 from public.inv_linea_producto y where y.vigente and y.location_id = r.location_id and y.proveedor = r.proveedor and y.llave = r.llave)
       or exists (select 1 from public.fe_linea_cuenta y where y.vigente and y.location_id = r.location_id and y.proveedor = r.proveedor and y.llave = r.llave)
       or (r.tabla = 'inv_linea_producto' and not exists (select 1 from public.inv_productos p where p.id = r.producto_id and p.activo)) then
      v_no := v_no + 1;
      continue;
    end if;
    if r.tabla = 'inv_linea_producto' then
      insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor, creado_por, creado_rol)
      values (r.location_id, r.proveedor, r.llave, r.codigo_comercial, r.cabys, r.detalle_norm, r.unidad, r.producto_id, r.factor, r.creado_por, r.creado_rol);
    else
      insert into public.fe_linea_cuenta (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, cuenta_pl, creado_por, creado_rol)
      values (r.location_id, r.proveedor, r.llave, r.codigo_comercial, r.cabys, r.detalle_norm, r.unidad, r.cuenta_pl, r.creado_por, r.creado_rol);
    end if;
    v_n := v_n + 1;
  end loop;
  raise notice '282 rollback: % regla(s) vieja(s) vuelven como copia vigente', v_n;
  if v_no > 0 then
    raise notice '282 rollback: % regla(s) vieja(s) no volvieron (su llave ya tiene otra regla o el artículo está inactivo)', v_no;
  end if;
  -- reglas vigentes por descripción para código = CABYS creadas después de la 282: dejan de resolver
  select count(*) into v_huerf from (
    select x.codigo_comercial, x.cabys, x.llave from public.inv_linea_producto x where x.vigente
    union all select x.codigo_comercial, x.cabys, x.llave from public.fe_linea_cuenta x where x.vigente) y
   where nullif(btrim(coalesce(y.codigo_comercial, '')), '') is not null and btrim(y.codigo_comercial) = btrim(coalesce(y.cabys, ''))
     and y.llave like 'd|%';
  if v_huerf > 0 then
    raise notice '282 rollback: % regla(s) por descripción con código = CABYS dejan de resolver (creadas después de la 282)', v_huerf;
  end if;
end
$rb282$;

-- 3. la llave de la 208, letra por letra
create or replace function public._inv_llave(p_codigo text, p_cabys text, p_detalle text, p_unidad text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select case when nullif(btrim(coalesce(p_codigo, '')), '') is not null
              then 'c|' || btrim(p_codigo) || '|' || coalesce(p_unidad, 's/u')
              else 'd|' || coalesce(nullif(btrim(coalesce(p_cabys, '')), ''), '-') || '|' || coalesce(public._inv_norm(p_detalle), '-')
                   || '|' || coalesce(p_unidad, 's/u') end;
$function$;
revoke all on function public._inv_llave(text, text, text, text) from public, anon;
grant execute on function public._inv_llave(text, text, text, text) to authenticated;
comment on function public._inv_llave(text, text, text, text) is null;
drop function public._inv_norm_llave(text);
drop table public.inv_llave_282;
do $chk$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public._inv_llave(text,text,text,text)'::regprocedure) is distinct from '847949438b92561cd3292e7e1f3f4151' then
    raise exception '282 rollback: _inv_llave no quedó como la de la 208';
  end if;
end
$chk$;
commit;
