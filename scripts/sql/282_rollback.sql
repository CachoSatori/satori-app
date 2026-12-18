-- 282 · Vuelta atrás de «la llave va por descripción cuando el código comercial es el CABYS».
-- 1. Las reglas que creó la 282 (inv_llave_282.regla_nueva) que sigan vigentes quedan reemplazadas (registro).
-- 2. Las reglas viejas con llave CABYS vuelven a vigentes (las MISMAS filas), salvo que ya haya otra vigente con su llave.
-- 3. _inv_llave vuelve EXACTA a la de la 208 (md5 847949438b92561cd3292e7e1f3f4151); se sacan _inv_norm_llave e inv_llave_282.
-- Las compras vuelven solas en la próxima sincronización (mismo mecanismo de cambio de regla; mismo artículo y costo).
-- Lo que alguien haya asociado DESPUÉS con una llave por descripción (p. ej. el script de vinos o líneas nuevas) queda como
-- regla que ya no resuelve nada: se avisa con NOTICE cuántas son y esas líneas vuelven a la regla vieja (o a «sin asociar»).
-- Con la 282 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10), no borrando el .sql.
begin;
do $rb282$
declare v_n int; v_huerf int;
begin
  if to_regclass('public.inv_llave_282') is null then
    raise exception '282 rollback: no está la 282 (falta inv_llave_282): se para sin tocar nada';
  end if;
  lock table public.inv_linea_producto, public.fe_linea_cuenta in share row exclusive mode;
  -- 1. las nuevas de la 282
  update public.inv_linea_producto x set vigente = false, reemplazado_en = now()
   where x.vigente and x.id in (select b.regla_nueva from public.inv_llave_282 b where b.tabla = 'inv_linea_producto' and b.regla_nueva is not null);
  update public.fe_linea_cuenta x set vigente = false, reemplazado_en = now()
   where x.vigente and x.id in (select b.regla_nueva from public.inv_llave_282 b where b.tabla = 'fe_linea_cuenta' and b.regla_nueva is not null);
  -- 2. las viejas vuelven (si su llave está libre en las dos tablas)
  update public.inv_linea_producto x set vigente = true, reemplazado_en = null, reemplazado_por = null
   where not x.vigente and x.id in (select b.regla_vieja from public.inv_llave_282 b where b.tabla = 'inv_linea_producto')
     and not exists (select 1 from public.inv_linea_producto y where y.vigente and y.location_id = x.location_id and y.proveedor = x.proveedor and y.llave = x.llave)
     and not exists (select 1 from public.fe_linea_cuenta y where y.vigente and y.location_id = x.location_id and y.proveedor = x.proveedor and y.llave = x.llave)
     and exists (select 1 from public.inv_productos p where p.id = x.producto_id and p.activo);
  update public.fe_linea_cuenta x set vigente = true, reemplazado_en = null, reemplazado_por = null
   where not x.vigente and x.id in (select b.regla_vieja from public.inv_llave_282 b where b.tabla = 'fe_linea_cuenta')
     and not exists (select 1 from public.inv_linea_producto y where y.vigente and y.location_id = x.location_id and y.proveedor = x.proveedor and y.llave = x.llave)
     and not exists (select 1 from public.fe_linea_cuenta y where y.vigente and y.location_id = x.location_id and y.proveedor = x.proveedor and y.llave = x.llave);
  select count(*) into v_n from (select distinct regla_vieja from public.inv_llave_282) b
   where not exists (select 1 from public.inv_linea_producto x where x.id = b.regla_vieja and x.vigente)
     and not exists (select 1 from public.fe_linea_cuenta x where x.id = b.regla_vieja and x.vigente);
  if v_n > 0 then
    raise notice '282 rollback: % regla(s) vieja(s) no volvieron (su llave ya tiene otra regla o el artículo está inactivo)', v_n;
  end if;
  -- reglas vigentes por descripción para código = CABYS que la 282 NO creó (creadas después): quedan sin resolver nada
  select count(*) into v_huerf from (
    select x.id, x.codigo_comercial, x.cabys, x.llave from public.inv_linea_producto x where x.vigente
    union all select x.id, x.codigo_comercial, x.cabys, x.llave from public.fe_linea_cuenta x where x.vigente) y
   where nullif(btrim(coalesce(y.codigo_comercial, '')), '') is not null and btrim(y.codigo_comercial) = btrim(coalesce(y.cabys, ''))
     and y.llave like 'd|%';
  if v_huerf > 0 then
    raise notice '282 rollback: % regla(s) por descripción con código = CABYS creadas después de la 282 dejan de resolver', v_huerf;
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
