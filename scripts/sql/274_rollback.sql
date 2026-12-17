-- 274 · Vuelta atrás del aviso de facturas sueltas (fase 1).
-- Solo lectura y decisiones de personas: no hay plata que deshacer. Deja fe_emisores_sin_destino con el cuerpo EXACTO de la
-- 231 (guarda: el vivo tiene que ser el de la 274), saca las funciones nuevas y la columna del arranque. Las tablas se borran
-- solo si están vacías; con decisiones reales se conservan (sin funciones que las escriban) y se corrige con una migración nueva.
-- Las decisiones ya tomadas en el cruce (fe_cruces «descartar») y en la 231 («no es proveedor») NO se deshacen: son de esas
-- tablas y se ven en el Cruce y en «Emisores sin proveedor» como cualquier otra.
-- Con la 274 en el ledger de prod, la vuelta atrás va como migración nueva (regla 10); este archivo no toca el ledger.
-- En STAGING, después de correrlo, la fila del ledger se saca a mano (solo staging):
--   delete from supabase_migrations.schema_migrations where version = '274';
begin;
do $guarda274r$
begin
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_emisores_sin_destino(text)'::regprocedure) is distinct from '6a6bb00b57bf84d9db8c246c3f49f44f' then
    raise exception '274 rollback: fe_emisores_sin_destino no es la de la 274 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda274r$;
create or replace function public.fe_emisores_sin_destino(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';
  end if;
  return coalesce((
    with fe as (
      select k.emisor_cedula as cedula, count(*) as n_fe, max(k.fecha_emision) as ultima,
             (array_agg(k.emisor_nombre_comercial order by k.fecha_emision desc nulls last, k.clave desc))[1] as nc,
             (array_agg(k.emisor_nombre order by k.fecha_emision desc nulls last, k.clave desc))[1] as nr
        from public.fe_comprobantes k
       where k.emisor_cedula is not null and k.estado_parseo = 'ok'
         and k.fecha_emision >= public.fe_corte_historico()
         and (p_local is null or k.location_id = p_local)
       group by k.emisor_cedula),
    sin as (
      select fe.* from fe
       where not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = fe.cedula and ep.activo)
         and not exists (select 1 from public.fe_emisor_destino d where d.cedula = fe.cedula and d.vigente)
         and not exists (select 1 from public.fe_emisor_gasto g where g.cedula = fe.cedula and g.vigente)
         and not exists (select 1 from public.fe_emisor_servicio s where s.cedula = fe.cedula and s.vigente)),
    -- proveedores activos sin cédula, con su nombre y alias normalizados UNA vez (P2)
    cand as materialized (
      select s.id, public._proveedor_norm(s.name) as n from public.suppliers s where s.is_active and s.cedula is null
      union
      select s.id, public._proveedor_norm(a) from public.suppliers s, unnest(coalesce(s.aliases, '{}')) a
       where s.is_active and s.cedula is null),
    sinn as materialized (select sin.*, public._proveedor_norm(sin.nc) as nnc, public._proveedor_norm(sin.nr) as nnr,
                                 public._emisor_decidido_a_mano(sin.cedula) as a_mano from sin),
    m as (
      select sinn.*, coalesce((select array_agg(distinct c.id order by c.id) from cand c
                                where c.n is not null and c.n in (sinn.nnc, sinn.nnr)), '{}') as ids
        from sinn)
    select jsonb_agg(jsonb_build_object(
             'cedula', m.cedula, 'nombre', coalesce(nullif(btrim(m.nc), ''), m.nr), 'razon_social', m.nr,
             'n_fe', m.n_fe, 'ultima', m.ultima,
             'sugerencia', case when m.a_mano then 'a_mano' else case cardinality(m.ids) when 0 then 'alta' when 1 then 'mismo_nombre' else 'ambiguo' end end,
             'sugerido_supplier_id', case when not m.a_mano and cardinality(m.ids) = 1 then m.ids[1] end)
           order by m.n_fe desc, m.cedula)
      from m), '[]'::jsonb);
end
$$;
revoke all on function public.fe_emisores_sin_destino(text) from public, anon, authenticated;
grant execute on function public.fe_emisores_sin_destino(text) to authenticated;
drop function if exists public.fe_suelta_deshacer(uuid);
drop function if exists public.fe_suelta_descartar(uuid, text, text);
drop function if exists public.fe_suelta_posponer(uuid);
drop function if exists public._fe_suelta_validar(uuid);
drop function if exists public.fe_sueltas_resumen();
drop function if exists public.fe_sueltas(text);
drop function if exists public._fe_suelta_pospuesta(uuid);
drop function if exists public._fe_sueltas_calc(text);
drop function if exists public._fe_emisor_con_destino(text);
alter table public.fe_ajustes drop column if exists sueltas_desde;
do $rb274$
begin
  if exists (select 1 from public.fe_aviso_suelta) or exists (select 1 from public.fe_aviso_suelta_bitacora) then
    raise notice '274 rollback: hay decisiones guardadas; se conservan fe_aviso_suelta y su bitácora (sin funciones que las escriban)';
    return;
  end if;
  drop table public.fe_aviso_suelta_bitacora;
  drop table public.fe_aviso_suelta;
  drop function public._fe_aviso_suelta_bitacora_inmutable();
  drop function public._fe_aviso_suelta_inmutable();
end
$rb274$;
commit;
