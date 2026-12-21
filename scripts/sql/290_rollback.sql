-- 290_rollback · vuelta atrás de la mig 290: saca club_invitaciones_grupales_mes y club_cumple_preparar, y vuelve el aviso vigente a v1.3 (default
-- y locales). La fila v1.4 de club_avisos_privacidad QUEDA: la tabla es de solo inserción (club_inmutable_trg) y quien
-- aceptó v1.4 conserva esa versión en su fila. Reaplicar la 290 después es seguro (on conflict). Si la 290 ya está en el
-- ledger de prod, esto va como migración nueva y el .sql de la 290 se queda en main (regla 10); club-web vuelve a v1.3
-- con el revert del merge, EL MISMO DÍA (si no, la base rechaza las altas: la versión de club-web tiene que ser la vigente).

begin;

do $guarda290r$
begin
  if to_regprocedure('public.club_invitaciones_grupales_mes(date,text)') is null then
    raise exception '290r: club_invitaciones_grupales_mes no existe: se para sin tocar nada';
  end if;
end
$guarda290r$;

drop function public.club_invitaciones_grupales_mes(date, text);
drop function if exists public.club_cumple_preparar(uuid, text);
alter table public.club_config alter column aviso_privacidad_version set default 'v1.3';
update public.club_config set aviso_privacidad_version = 'v1.3' where aviso_privacidad_version = 'v1.4';

commit;
