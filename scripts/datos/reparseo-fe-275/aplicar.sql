-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ Reparseo 275 · completa fe_comprobantes.receptor_nombre de las FE viejas (script de datos) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
-- PLANTILLA. No se corre tal cual: `reparseo.ts extraer` reemplaza la marca de DATOS por las filas leídas del XML
-- guardado en Storage (mismo parser que fe-ingesta: src/shared/fe/parseFe.ts) y escribe dos archivos FUERA del repo:
--   ensayo-<ref>.sql  (termina en ROLLBACK)  ·  aplicar-<ref>.sql  (termina en COMMIT)
-- Esos archivos llevan el nombre del receptor: NUNCA van al repo, a un PR ni a un chat; solo al conector del ref.
--
-- QUÉ HACE: por cada fila (clave, sha del XML, nombre leído) llama a public.fe_receptor_completar (mig 275), que
-- llena receptor_nombre SOLO si está vacío y SOLO si el sha coincide. No duplica la normalización: es la de la base.
-- NO toca: ninguna otra columna ni tabla, cash_movements (I5), fe_clasificaciones, caja_pendiente_fe, sagrados, cierres.
-- GUARDAS (cualquiera aborta TODO): ledger = el esperado · huella de fe_receptor_completar · cero reglas de cuenta del
-- receptor vigentes (con reglas, el trigger de la 275 podría clasificar o generar pendientes: se para y se re-firma) ·
-- cada fila de datos apunta a UNA FE con esa clave y ese sha · tocadas = las previstas · ninguna FE fuera del universo
-- cambia · cash_movements, fe_clasificaciones, caja_pendiente_fe y fe_cuenta_aplicada no cambian.
-- SALIDA: una fila con conteos e `ids_tocadas` (uuid separados por coma) → se guarda para la vuelta atrás (rollback.sql).
-- Lección (r): si el ledger cambia, se edita LEDGER_ESPERADO y se re-firma con el md5 nuevo.

begin;
set local transaction isolation level repeatable read;   -- conteos de guarda sobre una foto fija (lo ajeno no cuenta)
set local statement_timeout = '120s';

-- ── 0. Guardas de entrada ─────────────────────────────────────────────────────────────────────
do $g$
declare
  LEDGER_ESPERADO constant text := '286';
  HUELLA_COMPLETAR constant text := 'c605d6130ac8c7c227a30fde1660bc10';   -- md5(pg_get_functiondef) en prod, 19-dic
  v text;
begin
  select max(version) into v from supabase_migrations.schema_migrations;
  if v is distinct from LEDGER_ESPERADO then
    raise exception 'GUARDA_LEDGER: ledger % (esperado %). Re-firmar con el número nuevo (lección r).', v, LEDGER_ESPERADO;
  end if;
  if md5(pg_get_functiondef('public.fe_receptor_completar(text,text,text)'::regprocedure)) is distinct from HUELLA_COMPLETAR then
    raise exception 'GUARDA_HUELLA: fe_receptor_completar cambió desde la firma';
  end if;
  if exists (select 1 from public.proveedor_fe_cuenta_regla r where r.vigente and r.activo) then
    raise exception 'GUARDA_REGLAS: hay reglas de cuenta del receptor vigentes; el trigger de la 275 actuaría. Parar y re-firmar.';
  end if;
end
$g$;

create temp table _rp275 (clave text primary key, sha text not null, nombre text not null) on commit drop;

-- @@DATOS@@

-- ── 1. Foto de antes ───────────────────────────────────────────────────────────────────────────
create temp table _rp275_antes on commit drop as
select (select count(*) from public.cash_movements)                       as cash_movements,
       (select count(*) from public.fe_clasificaciones)                   as fe_clasificaciones,
       (select count(*) from public.caja_pendiente_fe)                    as caja_pendiente_fe,
       (select count(*) from public.fe_cuenta_aplicada)                   as fe_cuenta_aplicada,
       (select count(*) from public.fe_comprobantes where receptor_nombre is null) as fe_nulos,
       (select md5(coalesce(string_agg(id::text || '|' || receptor_nombre, ',' order by id), ''))
          from public.fe_comprobantes where receptor_nombre is not null)  as huella_llenas,
       (select count(*) from _rp275)                                      as filas_datos;

-- Universo = FE con esa clave y ese sha y receptor_nombre vacío (nombre no vacío). Lo demás no se toca.
create temp table _rp275_tocadas on commit drop as
select c.id
  from public.fe_comprobantes c
  join _rp275 d on d.clave = c.clave and d.sha = c.xml_sha256
 where c.receptor_nombre is null and nullif(btrim(d.nombre), '') is not null;

do $g$
declare v_sin_fe integer;
begin
  select count(*) into v_sin_fe from _rp275 d
   where not exists (select 1 from public.fe_comprobantes c where c.clave = d.clave and c.xml_sha256 = d.sha);
  if v_sin_fe > 0 then
    raise exception 'GUARDA_DATOS: % fila(s) de datos sin FE con esa clave y ese sha (¿cambió el XML desde la extracción?)', v_sin_fe;
  end if;
end
$g$;

-- ── 2. Completar (la función de la base: solo vacío, solo ese sha) ──────────────────────────────
create temp table _rp275_res on commit drop as
select public.fe_receptor_completar(d.clave, d.sha, d.nombre) as r from _rp275 d order by d.clave;

-- ── 3. Guardas de salida ──────────────────────────────────────────────────────────────────────
do $g$
declare
  a _rp275_antes%rowtype;
  n_prev integer; n_ok integer; n_aun_nulas integer; v_huella text; v_nulos bigint;
begin
  select * into a from _rp275_antes;
  select count(*) into n_prev from _rp275_tocadas;
  select count(*) filter (where r = 'completado') into n_ok from _rp275_res;
  if n_ok <> n_prev then
    raise exception 'GUARDA_CONTEO: completadas % ≠ previstas %', n_ok, n_prev;
  end if;
  select count(*) into n_aun_nulas from public.fe_comprobantes c join _rp275_tocadas t on t.id = c.id where c.receptor_nombre is null;
  if n_aun_nulas > 0 then
    raise exception 'GUARDA_CONTEO: % FE previstas siguen vacías', n_aun_nulas;
  end if;
  select count(*) into v_nulos from public.fe_comprobantes where receptor_nombre is null;
  if v_nulos <> a.fe_nulos - n_prev then
    raise exception 'GUARDA_UNIVERSO: vacías antes % − tocadas % ≠ vacías después %', a.fe_nulos, n_prev, v_nulos;
  end if;
  -- ninguna FE que ya tenía nombre cambió (lección j: nunca pisar)
  select md5(coalesce(string_agg(c.id::text || '|' || c.receptor_nombre, ',' order by c.id), '')) into v_huella
    from public.fe_comprobantes c where c.receptor_nombre is not null and not exists (select 1 from _rp275_tocadas t where t.id = c.id);
  if v_huella is distinct from a.huella_llenas then
    raise exception 'GUARDA_UNIVERSO: cambió el nombre de una FE que ya lo tenía';
  end if;
  if (select count(*) from public.cash_movements)     <> a.cash_movements
  or (select count(*) from public.fe_clasificaciones) <> a.fe_clasificaciones
  or (select count(*) from public.caja_pendiente_fe)  <> a.caja_pendiente_fe
  or (select count(*) from public.fe_cuenta_aplicada) <> a.fe_cuenta_aplicada then
    raise exception 'GUARDA_EFECTOS: el reparseo tocó caja, clasificaciones, pendientes o fe_cuenta_aplicada';
  end if;
end
$g$;

-- ── 4. Reporte (sin nombres ni montos) ─────────────────────────────────────────────────────────
select a.filas_datos,
       (select count(*) from _rp275_tocadas)                                   as tocadas,
       (select count(*) filter (where r = 'sin_cambio') from _rp275_res)        as sin_cambio,
       a.fe_nulos                                                               as vacias_antes,
       (select count(*) from public.fe_comprobantes where receptor_nombre is null) as vacias_despues,
       (select md5(coalesce(string_agg(id::text, ',' order by id), '')) from _rp275_tocadas) as md5_ids,
       (select string_agg(id::text, ',' order by id) from _rp275_tocadas)       as ids_tocadas
  from _rp275_antes a;

-- @@FIN@@ (ensayo: rollback · aplicar: commit)
