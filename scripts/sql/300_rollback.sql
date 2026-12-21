-- Vuelta atrás de la 300 (exactas solas). Como migración NUEVA (regla 10: el .sql de la 300 se queda en main), junto con el revert
-- de la pantalla. Solo con firma. Para apagarla sin volver atrás: update compras_avisos_local set exactas_solas = false (por local).
--   · Saca fe_pago_exactas_unir y las tres internas; fe_pago_exactas vuelve letra por letra a la 264.
--   · Las uniones que hizo la app NO se deshacen: son parejas exactas y se deshacen de a una con fe_pago_grupo_deshacer. Lo que tiene
--     datos se queda, para no perder el rastro y para que volver a aplicar la 300 (con otro número) funcione y respete todo:
--     origen 'exacta_auto', motivo_suelta y confirmado_por sin NOT NULL (si hay uniones de la app), fe_exacta_no_sola (si alguien
--     deshizo alguna) y exactas_solas (si algún local está apagado). Sin datos, el esquema queda como en la 299.
--   · Ojo: sin la 300 nadie suelta esas uniones si el pago cambia después.
begin;
drop function public.fe_pago_exactas_unir(text);
create or replace function public.fe_pago_exactas(p_local text default null, p_con_cruce boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_conc jsonb;
  v_res  jsonb;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 120);
  v_res := jsonb_build_object('pares', coalesce((
    select jsonb_agg(jsonb_build_object('movimiento', x.movimiento, 'comprobante', x.comprobante, 'location_id', x.location_id,
                                        'moneda', x.moneda, 'monto', x.monto, 'esperado', x.esperado, 'dias', x.dias,
                                        'fecha_pago', x.fecha_pago, 'fecha_fe', x.fecha_fe, 'tipo', x.tipo, 'n_pagos', x.n_pagos)
                     order by x.fecha_pago, x.movimiento)
      from public._fe_pago_exactas(p_local, v_conc) x), '[]'::jsonb));
  if coalesce(p_con_cruce, false) then
    v_res := v_res || jsonb_build_object('cruce', v_conc);
  end if;
  return v_res;
end;
$function$;
comment on function public.fe_pago_exactas(text, boolean) is
  'Mig 264. { pares: [ { movimiento, comprobante, location_id, moneda, monto, esperado, dias, fecha_pago, fecha_fe, tipo (exacta | empate), n_pagos } ], cruce? }: la pareja exacta 1 a 1 de cada pago sin cruce (ver _fe_pago_exactas); con p_con_cruce, también el cruce (fe_conciliacion(local, 120)) para no leerlo dos veces. Owner, contador y manager de su local. Solo lectura.';
drop function public._fe_pago_exactas_json(text, jsonb);
drop function public._fe_exactas_por_unir(text, jsonb);
drop function public._fe_exactas_por_soltar(text, jsonb);
drop function public._fe_exactas_con_foto(jsonb);
drop trigger trg_fe_pago_grupos_no_sola on public.fe_pago_grupos;
drop function public._fe_exacta_no_sola_anotar();
do $rollback300$
begin
  if not exists (select 1 from public.compras_avisos_local where not exactas_solas) then
    alter table public.compras_avisos_local drop column exactas_solas;
  end if;
  if not exists (select 1 from public.fe_exacta_no_sola) then
    drop table public.fe_exacta_no_sola;
  end if;
  if exists (select 1 from public.fe_pago_grupos where origen = 'exacta_auto') then
    raise notice '300: hay uniones de la app: se quedan con su rastro';
  else
    alter table public.fe_pago_grupos drop constraint fe_pago_grupos_motivo_chk;
    alter table public.fe_pago_grupos drop constraint fe_pago_grupos_persona_chk;
    alter table public.fe_pago_grupos drop constraint fe_pago_grupos_origen_chk;
    alter table public.fe_pago_grupos drop column motivo_suelta;
    alter table public.fe_pago_grupos alter column confirmado_por set not null;
    alter table public.fe_pago_grupos add constraint fe_pago_grupos_origen_chk
      check (origen is null or origen in ('candidato_211', 'exacta_264', 'fe_servicio_272'));
  end if;
end
$rollback300$;
commit;
