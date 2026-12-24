-- 311 · Vuelta atrás. En prod va como migración nueva (regla 10: el .sql de la 311 no se borra), junto con el revert del código.
-- Lo sumado a mano no se pierde: si hay filas, la tabla queda (cerrada, con su candado). Vacía, se va.
begin;

drop function public.recetario_alergenos();
drop function public.recetario_alergenos_sumar(text, uuid, text[]);
drop function public.recetario_alergenos_quitar(bigint, text, text);
drop function public.recetario_alergenos_jefe(text, text, uuid, text);
drop function public._recetario_alergenos_solo_owner();
drop function public._recetario_alergenos_estado();
drop function public._recetario_alergenos_palabras(text);
drop trigger trg_inv_receta_versiones_alergenos on public.inv_receta_versiones;
drop function public._recetario_alergenos_sin_vacia();
comment on column public.inv_receta_insumos.alergenos is null;
comment on column public.inv_receta_versiones.alergenos is null;
do $tablas311$ begin
  if not exists (select 1 from public.inv_receta_alergenos_sumados) then
    drop table public.inv_receta_alergenos_sumados;
    drop function public._recetario_alergenos_candado();
  end if;
end $tablas311$;

commit;
