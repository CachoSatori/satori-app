-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ Reparseo 275 · VUELTA ATRÁS: devuelve a null receptor_nombre de EXACTAMENTE las FE tocadas ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
-- PLANTILLA. `reparseo.ts vuelta <archivo-ids> <salida>` reemplaza la marca de IDS por los uuid de `ids_tocadas` que
-- devolvió aplicar-<ref>.sql (solo uuid: sin nombres ni montos). Guardas: ledger esperado, cero reglas vigentes, cada id
-- existe y tiene nombre, toca exactamente esa cantidad, nada fuera de la lista cambia y no se tocan caja,
-- clasificaciones, pendientes ni fe_cuenta_aplicada. Una sola transacción.
-- Límite: si entre el reparseo y la vuelta atrás la FE se releyó con la Edge nueva (mismo nombre), también vuelve a null.

begin;
set local transaction isolation level repeatable read;
set local statement_timeout = '120s';

do $g$
declare
  LEDGER_ESPERADO constant text := '286';
  v text;
begin
  select max(version) into v from supabase_migrations.schema_migrations;
  if v is distinct from LEDGER_ESPERADO then
    raise exception 'GUARDA_LEDGER: ledger % (esperado %). Re-firmar (lección r).', v, LEDGER_ESPERADO;
  end if;
  if exists (select 1 from public.proveedor_fe_cuenta_regla r where r.vigente and r.activo) then
    raise exception 'GUARDA_REGLAS: hay reglas de cuenta del receptor vigentes; parar y re-firmar.';
  end if;
end
$g$;

create temp table _rp275_vuelta (id uuid primary key) on commit drop;

-- @@IDS@@

create temp table _rp275_vantes on commit drop as
select (select count(*) from _rp275_vuelta)                                as n_ids,
       (select count(*) from public.fe_comprobantes c join _rp275_vuelta v on v.id = c.id where c.receptor_nombre is not null) as n_con_nombre,
       (select count(*) from public.fe_comprobantes where receptor_nombre is null) as fe_nulos,
       (select md5(coalesce(string_agg(c.id::text || '|' || c.receptor_nombre, ',' order by c.id), ''))
          from public.fe_comprobantes c where c.receptor_nombre is not null
           and not exists (select 1 from _rp275_vuelta v where v.id = c.id)) as huella_otras,
       (select count(*) from public.cash_movements)     as cash_movements,
       (select count(*) from public.fe_clasificaciones) as fe_clasificaciones,
       (select count(*) from public.caja_pendiente_fe)  as caja_pendiente_fe,
       (select count(*) from public.fe_cuenta_aplicada) as fe_cuenta_aplicada;

do $g$
declare a _rp275_vantes%rowtype;
begin
  select * into a from _rp275_vantes;
  if a.n_ids = 0 then raise exception 'GUARDA_IDS: lista vacía'; end if;
  if a.n_con_nombre <> a.n_ids then
    raise exception 'GUARDA_IDS: % de % ids no existen o ya están vacíos', a.n_ids - a.n_con_nombre, a.n_ids;
  end if;
end
$g$;

update public.fe_comprobantes c set receptor_nombre = null
  from _rp275_vuelta v where v.id = c.id and c.receptor_nombre is not null;

do $g$
declare a _rp275_vantes%rowtype; v_nulos bigint; v_huella text;
begin
  select * into a from _rp275_vantes;
  select count(*) into v_nulos from public.fe_comprobantes where receptor_nombre is null;
  if v_nulos <> a.fe_nulos + a.n_ids then
    raise exception 'GUARDA_CONTEO: vacías antes % + ids % ≠ vacías después %', a.fe_nulos, a.n_ids, v_nulos;
  end if;
  select md5(coalesce(string_agg(c.id::text || '|' || c.receptor_nombre, ',' order by c.id), '')) into v_huella
    from public.fe_comprobantes c where c.receptor_nombre is not null
     and not exists (select 1 from _rp275_vuelta v where v.id = c.id);
  if v_huella is distinct from a.huella_otras then
    raise exception 'GUARDA_UNIVERSO: cambió una FE fuera de la lista';
  end if;
  if (select count(*) from public.cash_movements)     <> a.cash_movements
  or (select count(*) from public.fe_clasificaciones) <> a.fe_clasificaciones
  or (select count(*) from public.caja_pendiente_fe)  <> a.caja_pendiente_fe
  or (select count(*) from public.fe_cuenta_aplicada) <> a.fe_cuenta_aplicada then
    raise exception 'GUARDA_EFECTOS: la vuelta atrás tocó caja, clasificaciones, pendientes o fe_cuenta_aplicada';
  end if;
end
$g$;

select a.n_ids as devueltas_a_null, a.fe_nulos as vacias_antes,
       (select count(*) from public.fe_comprobantes where receptor_nombre is null) as vacias_despues,
       (select md5(string_agg(id::text, ',' order by id)) from _rp275_vuelta) as md5_ids
  from _rp275_vantes a;

-- @@FIN@@ (ensayo: rollback · aplicar: commit)
