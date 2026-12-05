-- Vuelta atrás de la mig 231 (proveedor único). Orden inverso.
-- Qué vuelve: fe_emisor_proveedor deja de derivarse y vuelve a ser lo que escribe el owner (como en la 207); se van el
-- índice único, los triggers, las funciones y el interruptor `fe_ajustes.proveedor_alta_auto`.
-- Qué QUEDA (spec §3.3 regla 2 y C-5 «las columnas quedan»): las columnas cedula / cedula_tipo / razon_social /
-- cedula_origen de suppliers (sin restricción de unicidad) y la tabla fe_emisor_destino (decisiones de personas), en
-- solo lectura. Los proveedores que se dieron de alta desde la factura quedan como proveedores comunes (tienen o pueden
-- tener egresos en Caja: no se borran). Por eso la 231 NO se puede volver a aplicar sobre esta base sin limpiar a mano.
-- Acompaña un PR que saca supabase/migrations/231_proveedor_unico.sql de main (si no, Branching la reaplica); si la 231
-- ya está en el ledger de prod, el .sql NO se borra (regla 10): se corrige con migración nueva.
begin;
do $rb231$
begin
  if to_regprocedure('public._proveedor_resolver_emisor(text,text)') is null then
    raise exception '231_rollback: la 231 no está en esta base: no hay nada que deshacer';
  end if;
end
$rb231$;
drop trigger trg_fe_comprobante_proveedor_auto on public.fe_comprobantes;
drop trigger trg_fe_emisor_proveedor_a_supplier on public.fe_emisor_proveedor;
drop trigger trg_suppliers_vinculo_derivado on public.suppliers;
drop trigger trg_suppliers_cedula on public.suppliers;
drop function public.proveedores_duplicados();
drop function public.fe_emisores_resolver(boolean);
drop function public.fe_emisores_no_proveedor();
drop function public.fe_emisores_sin_destino(text);
drop function public.fe_emisor_destino_quitar(text, text);
drop function public.fe_emisor_no_es_proveedor(text, text);
drop function public.proveedor_alta_desde_fe(text);
drop function public._fe_comprobante_proveedor_auto();
drop function public._proveedor_resolver_emisor(text, text);
drop function public._emisor_decidido_a_mano(text);
drop function public._fe_emisor_proveedor_a_supplier();
drop function public._suppliers_vinculo_derivado();
drop function public._suppliers_cedula();
drop function public._proveedor_rol();
alter table public.fe_ajustes drop column proveedor_alta_auto;
drop index public.suppliers_cedula_activa_uq;
-- fe_emisor_destino queda (solo lectura: sin grants de escritura y con su trigger de inmutable).
drop function public._proveedor_norm(text);
drop function public._cedula_norm(text);
commit;
