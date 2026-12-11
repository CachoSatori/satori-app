-- Vuelta atrás de la 253 (modo «solo horas»). Saca `pos_ndf_horas_completar`. Nada más: la 253 no creó columnas, tablas
-- ni permisos de tabla.
-- ORDEN: primero que nadie la llame (parar H3 en la PC; la Edge `ingest-ndf-horas` responde 500 sin la función, no escribe
-- nada), después esto.
-- LAS HORAS YA CARGADAS NO SE TOCAN ACÁ. Si además hay que deshacer los DATOS (volver a null las horas que completó),
-- es un paso aparte, con firma, descrito en docs/pases/PASE-253-horas-solo.md §7 (exacto porque antes de H1 todas las
-- líneas anteriores al corte tienen las cinco horas en null: lo muestra el humo «antes»).
-- Regla 10: si la 253 ya está en el ledger de prod, su .sql se queda en main y la vuelta atrás va como migración nueva con
-- este cuerpo.
begin;

do $g$
begin
  if to_regprocedure('public.pos_ndf_horas_completar(text,jsonb,boolean)') is null then
    raise exception '253 rollback: la 253 no está aplicada: no se toca nada';
  end if;
end
$g$;

drop function public.pos_ndf_horas_completar(text, jsonb, boolean);

commit;
