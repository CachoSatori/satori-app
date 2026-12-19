-- 284 · Vuelta atrás de los descuentos del PoS sin registrar y el descuento de empleado con QR.
-- Saca las funciones nuevas (nadie más las usa: la 284 no reemplazó ninguna). Las tablas pos_descuento_usos y empleado_qr
-- se borran SOLO si están vacías; con datos se conservan (auditoría: sin funciones nadie llega a ellas) y se corrige con
-- una migración nueva. No toca cierres, caja, Club ni sagrados.
-- Con la 284 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10); este archivo no toca el ledger.
-- En STAGING, después de correrlo, la fila del ledger se saca a mano (solo staging):
--   delete from supabase_migrations.schema_migrations where version = '284';
begin;
drop function if exists public.pos_descuento_mios(date);
drop function if exists public.pos_descuento_empleado_detalle(date, text, uuid);
drop function if exists public.pos_descuento_empleado_reporte(date, text);
drop function if exists public._pos_descuento_gerencia(text);
drop function if exists public._pos_descuento_mes(date);
drop function if exists public._pos_descuento_uso_ticket(public.pos_descuento_usos);
drop function if exists public.pos_descuento_club_anotar(text, uuid, uuid, text, uuid);
drop function if exists public.pos_descuento_empleado_registrar(text, uuid, jsonb, text, uuid, text, uuid);
drop function if exists public.empleado_qr_leer(text, text);
drop function if exists public._empleado_qr_resolver(text, text);
drop function if exists public.empleado_qr_gerencia(uuid, text);
drop function if exists public.empleado_qr_renovar();
drop function if exists public.empleado_qr_mio();
drop function if exists public._empleado_qr_nuevo(uuid);
drop function if exists public.pos_descuentos_resumen(text, date, date);
drop function if exists public.pos_descuentos_cruce(text, date, date, text);
drop function if exists public._pos_descuento_ticket(text, uuid, text);
drop function if exists public._pos_descuento_ya_registrado(uuid);
drop function if exists public._pos_descuento_facturas_del_pedido(text, text, timestamptz);
drop function if exists public._pos_descuento_caja(text);
do $tablas284r$
begin
  if to_regclass('public.pos_descuento_usos') is not null and not exists (select 1 from public.pos_descuento_usos) then
    drop table public.pos_descuento_usos;
    drop function if exists public._pos_descuento_usos_solo_insercion();
  end if;
  if to_regclass('public.pos_descuento_usos') is null and to_regclass('public.empleado_qr') is not null
     and not exists (select 1 from public.empleado_qr) then
    drop table public.empleado_qr;
  end if;
  if to_regclass('public.pos_descuento_usos') is null then
    drop function if exists public._pos_area_norm(text);
    drop function if exists public._pos_mesa_norm(text);
    drop function if exists public._pos_descuento_banda(numeric);
    drop function if exists public._pos_descuento_pct(numeric, numeric, numeric, numeric);
    drop function if exists public._pos_jornada(timestamptz);
  end if;
end
$tablas284r$;
commit;
