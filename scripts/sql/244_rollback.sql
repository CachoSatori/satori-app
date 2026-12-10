-- 244_rollback · Conteo físico C1: saca las funciones de la 244. Las TABLAS se borran solo si están vacías: si ya hay
-- lugares, jefes, aparatos o conteos de personas, se quedan (sin funciones nadie escribe; la RLS sigue) y se avisa.
-- No toca nada que la 244 no creó. En el mismo momento va el PR que saca el .sql de main (si no, Branching la reaplica).
begin;
do $rb244$
declare f text; t text; v_n bigint;
begin
  foreach f in array array[
      'public.inv_aparato_enviar(text,jsonb)', 'public.inv_aparato_vez_pasada(text,uuid,uuid,numeric)',
      'public.inv_aparato_catalogo(text,text)', 'public.inv_aparato_activar(text)',
      'public.inv_stock(text,text,date)', 'public.inv_conteo_aprobar(uuid)', 'public.inv_conteo_enviar(text,jsonb)',
      'public.inv_conteo_catalogo(text,text)', 'public.inv_aparato_revocar(uuid)', 'public.inv_aparatos(text)',
      'public.inv_aparato_codigo(text,text[],text)', 'public.inv_lugares(text,text)', 'public.inv_lugar_productos(uuid,uuid[])',
      'public.inv_lugar_baja(uuid)', 'public.inv_lugar_guardar(text,text,uuid,text,integer)',
      'public.inv_conteo_area_configurar(text,text,date,boolean)', 'public.inv_jefe_area_marcar(uuid,text,text,boolean)',
      'public._inv_anclas(text,text,date)', 'public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)',
      'public._inv_conteo_catalogo(text,text)', 'public._inv_banda(uuid,uuid)', 'public._inv_conteo_empleados(text)',
      'public._inv_aparato(text)', 'public._inv_puede_contar(text)', 'public._inv_puede_configurar(text,text)',
      'public._inv_conteo_gerencia(text)', 'public._inv_hoy_cr()', 'public._inv_conteo_fecha(date)'] loop
    execute format('drop function if exists %s', f);
  end loop;
  -- tablas en orden inverso de dependencias; solo si TODAS están vacías (una decisión de una persona no se borra)
  select (select count(*) from public.inv_conteo_lineas) + (select count(*) from public.inv_conteo_envios)
       + (select count(*) from public.inv_dispositivo_codigos) + (select count(*) from public.inv_dispositivos)
       + (select count(*) from public.inv_producto_lugar) + (select count(*) from public.inv_lugares)
       + (select count(*) from public.inv_jefes_area) + (select count(*) from public.inv_conteo_areas) into v_n;
  if v_n = 0 then
    foreach t in array array['inv_conteo_lineas', 'inv_conteo_envios', 'inv_dispositivo_codigos', 'inv_dispositivos',
                             'inv_producto_lugar', 'inv_lugares', 'inv_jefes_area', 'inv_conteo_areas'] loop
      execute format('drop table public.%I', t);
    end loop;
  else
    raise notice '244 rollback: las tablas del conteo tienen % filas de personas: se conservan (sin funciones, con RLS)', v_n;
  end if;
  if to_regprocedure('public.inv_stock(text,text,date)') is not null or to_regprocedure('public._inv_aparato(text)') is not null then
    raise exception '244 rollback: quedó alguna función de la 244';
  end if;
end $rb244$;
commit;
