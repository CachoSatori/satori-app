-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 313 · Confirmar un pago contra su factura ya no recalcula todo el cruce (E15)        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (desde el 6-ene). Entra por merge → Branching.
--
-- SÍNTOMA (prod, 21-dic): 8 de 14 «Confirmar» cortados a los 8 s, y 2 de 6 uniones solas.
-- CAUSA: fe_pago_exacta_confirmar (264) lee fe_conciliacion(local, 120), o sea TODO el cruce del local, para quedarse con UNA
--   pareja. No es espera de candados ni de disco: es procesador (~70 ms de armar el plan de ~60 CTE + ~180 ms de cruce, en calma,
--   y crece con el historial). Con 14 juntas en una base de 2 procesadores, cada una espera a las demás y pasa el tope. Ningún
--   índice lo arregla: el tiempo está repartido entre todas las partes. fe_pago_exactas_unir (300) hace lo mismo en CADA vuelta,
--   y cuando hay algo por unir tira lo leído y la pantalla vuelve a llamar.
-- ARREGLO: el mismo cruce, solo con las facturas y las fotos que pueden tocar a ese proveedor.
--   1. _fe_conciliacion_de(local, días, facturas, fotos): fe_conciliacion con DOS filtros más. No se escribe a mano: la arma esta
--      migración a partir de la función viva (con guarda md5), así las reglas son las mismas letra por letra.
--   2. _fe_conciliacion_proveedores(local, proveedores): elige esas facturas y fotos, y devuelve el cruce de esos proveedores.
--      Red: si algún día alguien cambia fe_conciliacion y no rehace la 1, contesta la lectura completa: lento, nunca distinto.
--   3. fe_pago_exacta_confirmar: igual que antes, con (2) en lugar del cruce entero. Mismos candados, mensajes y permisos.
--   4. fe_pago_exactas_unir: primero mira, con (2), los proveedores donde puede haber algo por unir (una consulta de tablas). Si
--      hay trabajo, lo hace y contesta «releer» sin haber leído todo. La lectura completa queda para la vuelta que la devuelve.
-- POR QUÉ DA LO MISMO: una factura se cruza con una foto por cédula, por clave o a mano. (2) trae todas las facturas de las
--   cédulas del proveedor, todas las fotos que podrían tocarlas y las facturas que ya tomaron esas fotos; lo demás no participa.
--   La asignación de parejas (_fe_pago_exactas) es por proveedor y local. Lo prueba 313_equivalencia.py, vieja contra nueva.
-- NO CAMBIA: fe_conciliacion, _fe_pago_exactas, _fe_sueltas_calc, fe_sueltas ni fe_sueltas_resumen (las cambia la 308), ninguna
--   tabla, ningún permiso. No escribe cash_movements (I5). Sin pg_net, Edge ni sagrados. No depende de la 308 a la 312.
-- Vuelta atrás: scripts/sql/313_rollback.sql. Pruebas: 313_pruebas.py, 313_equivalencia.py, 313_concurrencia.py, 313_medir.py.
-- PASE: docs/pases/PASE-313-confirmar-rapido.md.

begin;

-- ── 0. Guarda (R13) ─────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda313$
declare f record;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '313') then
    raise exception '313: ya está en el ledger: se para sin tocar nada';
  end if;
  for f in select * from (values
      ('public.fe_conciliacion(text,integer)',        '7d8d2d4acc86b578799a6570f55d6263'),
      ('public._fe_pago_exactas(text,jsonb)',         '53d498e9b69151a7d6d368c1ff5b2863'),
      ('public._fe_exactas_por_soltar(text,jsonb)',   '85481c3596b5193a5927d59fb8ae9b77'),
      ('public._fe_exactas_por_unir(text,jsonb)',     '485d21db27e6e29c0077505322054d88'),
      ('public._fe_exactas_con_foto(jsonb)',          '22c7555dc7c9d54b0e5c2c8a6aea26c4'),
      ('public.fe_pago_exacta_confirmar(uuid)',       '26fe4cc0fe72043bdc8ac5c673e14ffa'),
      ('public.fe_pago_exactas_unir(text)',           'c3d34468ef416e652ec619d0a84eea3b')) x(fn, md5) loop
    if to_regprocedure(f.fn) is null
       or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = to_regprocedure(f.fn)) is distinct from f.md5 then
      raise exception '313: % no es la esperada (md5 distinto o falta): se para sin tocar nada', f.fn;
    end if;
  end loop;
  -- la red de _fe_conciliacion_proveedores compara el texto tal cual (sacar los espacios en cada llamada cuesta 17 ms)
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '9cbab6a75216ac3f92c81609b34e90fe' then
    raise exception '313: fe_conciliacion tiene otros espacios: se para sin tocar nada';
  end if;
  if exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
              and p.proname in ('_fe_conciliacion_de', '_fe_conciliacion_proveedores', '_fe_exactas_proveedores_posibles')) then
    raise exception '313: ya existe algo de la 313: se para sin tocar nada';
  end if;
end
$guarda313$;

-- ── 1. _fe_conciliacion_de: fe_conciliacion con dos filtros más ───────────────────────────────────────────────────────
do $armar313$
declare
  d text := pg_get_functiondef('public.fe_conciliacion(text,integer)'::regprocedure);
  r record;
begin
  for r in select * from (values
      -- el nombre y los argumentos
      ('FUNCTION public.fe_conciliacion(p_location_id text DEFAULT NULL::text, p_dias integer DEFAULT 120)',
       'FUNCTION public._fe_conciliacion_de(p_location_id text, p_dias integer, p_fes uuid[], p_docs uuid[])'),
      -- c0: las facturas y notas del período → solo estas
      (E'       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte\n',
       E'       and coalesce(c.fecha_emision, c.recibido_en) >= v_corte\n       and c.id = any (p_fes)   -- 313\n'),
      -- d0: las fotos vigentes → solo estas
      (E'       and d.created_at >= (v_desde - 45)::timestamp at time zone ''America/Costa_Rica''\n',
       E'       and d.created_at >= (v_desde - 45)::timestamp at time zone ''America/Costa_Rica''\n       and d.id = any (p_docs)   -- 313\n')) x(viejo, nuevo) loop
    if (length(d) - length(replace(d, r.viejo, ''))) <> length(r.viejo) then
      raise exception '313: no aparece una sola vez en fe_conciliacion: %', left(r.viejo, 80);
    end if;
    d := replace(d, r.viejo, r.nuevo);
  end loop;
  execute d;
end
$armar313$;
-- el plan se guarda en la conexión: armarlo cuesta tanto como correrlo, y con pocas facturas sirve siempre el mismo
alter function public._fe_conciliacion_de(text, integer, uuid[], uuid[]) set plan_cache_mode = force_generic_plan;
revoke all on function public._fe_conciliacion_de(text, integer, uuid[], uuid[]) from public, anon, authenticated;
comment on function public._fe_conciliacion_de(text, integer, uuid[], uuid[]) is
  'Mig 313. fe_conciliacion (273) con dos filtros más: solo esas facturas y esas fotos. La arma la migración desde la función viva: NO se edita a mano; si cambia fe_conciliacion, se rehace igual que en la 313. Sola no dice la verdad: la completa quien elige bien qué pasarle (_fe_conciliacion_proveedores). Interna, solo lectura.';

-- ── 2. _fe_conciliacion_proveedores: el cruce de unos proveedores ─────────────────────────────────────────────────────
create function public._fe_conciliacion_proveedores(p_local text, p_proveedores uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_ceds   text[];
  v_fes    uuid[];
  v_claves text[];
  v_provs  uuid[];
  v_docs   uuid[];
  v_conc   jsonb;
begin
  -- la red: _fe_conciliacion_de salió de ESTE texto de fe_conciliacion. Si cambió, la lectura completa
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '9cbab6a75216ac3f92c81609b34e90fe' then
    return public.fe_conciliacion(p_local, 120);
  end if;
  -- cédulas (solo dígitos, como compara el cruce) de los emisores vinculados, y todas sus facturas
  select coalesce(array_agg(distinct regexp_replace(ep.cedula, '\D', '', 'g')), '{}') into v_ceds
    from public.fe_emisor_proveedor ep where ep.activo and ep.supplier_id = any (p_proveedores);
  select coalesce(array_agg(c.id), '{}'), coalesce(array_agg(c.clave), '{}') into v_fes, v_claves
    from public.fe_comprobantes c where regexp_replace(coalesce(c.emisor_cedula, ''), '\D', '', 'g') = any (v_ceds);
  -- fotos que pueden tocarlas. La cédula de una foto con pago es la del proveedor del pago (260): su cédula o su emisor
  v_provs := array(
    select s.id from public.suppliers s where s.id = any (p_proveedores) or regexp_replace(coalesce(s.cedula, ''), '\D', '', 'g') = any (v_ceds)
    union
    select ep.supplier_id from public.fe_emisor_proveedor ep where ep.activo and ep.cedula = any (v_ceds));
  v_docs := array(
    select d.id from public.documents d join public.cash_movements m on m.id = d.linked_movement_id where m.supplier_id = any (v_provs)
    union
    select x.document_id from public.fe_cruces x where x.vigente and x.document_id is not null and x.comprobante_id = any (v_fes)   -- elegida a mano
    union
    select d.id from public.documents d where btrim(d.clave_fe) = any (v_claves)
    union
    select d.id   -- por lo leído en la foto (una foto puede traer varias facturas)
      from public.documents d
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos'
                  else jsonb_build_array(coalesce(d.raw_json, '{}'::jsonb)) end) x(v)
     where regexp_replace(coalesce(x.v ->> 'proveedor_cedula', ''), '\D', '', 'g') = any (v_ceds) or btrim(x.v ->> 'clave_fe') = any (v_claves));
  -- facturas de OTROS emisores que ya tomaron una de esas fotos (a mano o por la clave): la foto no está libre
  v_fes := array(
    select unnest(v_fes)
    union
    select x.comprobante_id from public.fe_cruces x where x.vigente and x.decision = 'elegir' and x.document_id = any (v_docs)
    union
    select c.id
      from public.documents d
     cross join lateral jsonb_array_elements(
             case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos'
                  else jsonb_build_array(coalesce(d.raw_json, '{}'::jsonb)) end) x(v)
      join public.fe_comprobantes c on c.clave in (btrim(d.clave_fe), btrim(x.v ->> 'clave_fe'))
     where d.id = any (v_docs));
  v_conc := public._fe_conciliacion_de(p_local, 120, v_fes, v_docs);
  -- las de otros emisores entraron solo para eso: de ellas no se miró todo, así que no salen
  return jsonb_build_object(
    'comprobantes', coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(v_conc -> 'comprobantes') with ordinality x(e, n)
                               where (e ->> 'supplier_id')::uuid = any (p_proveedores)), '[]'::jsonb),
    'recepciones', v_conc -> 'recepciones');
end;
$function$;
revoke all on function public._fe_conciliacion_proveedores(text, uuid[]) from public, anon, authenticated;
comment on function public._fe_conciliacion_proveedores(text, uuid[]) is
  'Mig 313. { comprobantes, recepciones }: las facturas de esos proveedores exactamente como salen en fe_conciliacion(local, 120), sin leer las de los demás. «recepciones» trae todas las fotos de sus pagos, y algunas de otros (de esas no se mira nada). Si fe_conciliacion cambió desde la 313, devuelve la completa. Interna, solo lectura.';

-- ── 3. _fe_exactas_proveedores_posibles: dónde puede haber algo por unir ──────────────────────────────────────────────
-- Solo un atajo de fe_pago_exactas_unir: decide QUÉ se mira primero, nunca qué se une. Si se le escapa algo, lo ve la lectura completa; si
-- avisa de más, cuesta una mirada chica de más. Por eso saca lo que calza pero nunca se une solo: si no, se miraría en cada apertura.
create function public._fe_exactas_proveedores_posibles(p_local text)
returns uuid[]
language sql
stable
security definer
set search_path = public, pg_temp
set enable_nestloop = off   -- como fe_conciliacion: con pocas filas estimadas recorría todas las fotos por cada pago
set jit = off
as $function$
  with loc as materialized (
    select l as id from unnest(public.mis_locales_estricto()) l
     where (p_local is null or l = p_local) and coalesce((select a.exactas_solas from public.compras_avisos_local a where a.location_id = l), true)
  ),
  pg as materialized (   -- pagos a proveedores sin factura unida; con_foto = trae foto de factura (manda el cruce por la foto, 264)
    select m.id, m.supplier_id as sup, m.location_id as loc, abs(m.amount_crc) as crc, abs(m.amount_usd) as usd, (m.created_at at time zone 'America/Costa_Rica')::date as fp,
           exists (select 1 from public.documents d where d.linked_movement_id = m.id and d.estado in ('nuevo', 'procesado')
                      and coalesce(nullif(d.raw_json ->> 'tipo', ''), d.tipo, 'factura') = 'factura') as con_foto
      from public.cash_movements m
     where m.supplier_id is not null and m.status is distinct from 'rechazado' and m.movement_type::text in ('egreso_mercaderia', 'egreso_operativo')
       and m.location_id in (select loc.id from loc) and m.created_at >= now() - interval '131 days'
       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id)
  ),
  nt as materialized (   -- notas de cada factura, a ojo: la cuenta buena es la del cruce
    select r.clave_ref, sum(case when n.tipo = 'nota_credito' then -n.total_comprobante else n.total_comprobante end) as aj
      from public.fe_referencias r join public.fe_comprobantes n on n.id = r.comprobante_id
     where r.clave_ref is not null and n.tipo in ('nota_credito', 'nota_debito') group by r.clave_ref
  ),
  f as materialized (   -- facturas vivas sin pago unido, sin decisión a mano sobre su foto y que ninguna persona separó
    select c.id, ep.supplier_id as sup, c.moneda as mon, c.total_comprobante as tot, (coalesce(c.fecha_emision, c.recibido_en) at time zone 'America/Costa_Rica')::date as fem,
           coalesce(nt.aj, 0) as notas
      from public.fe_comprobantes c
      join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo
      left join nt on nt.clave_ref = c.clave
     where c.tipo in ('factura', 'tiquete', 'factura_compra') and c.estado_parseo = 'ok'
       and coalesce(c.fecha_emision, c.recibido_en) >= (select public.fe_corte_historico())
       and coalesce(c.fecha_emision, c.recibido_en) >= now() - interval '121 days'
       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = c.id)
       and not exists (select 1 from public.fe_cruces x where x.vigente and x.comprobante_id = c.id)
       and not exists (select 1 from public.fe_exacta_no_sola n where n.comprobante_id = c.id)
  ),
  par as materialized (   -- por igualdad del monto entero (el de la factura y los de al lado): comparar todo con todo cuesta más que el cruce
    select distinct p.id as mov, p.sup, p.con_foto, k.id as cid, abs(p.fp - k.fem) as d
      from (select e.*, floor(e.esp) + unnest(array[-1, 0, 1]) as entero from (select f.*, unnest(array[f.tot, f.tot + f.notas]) as esp from f) e) k
      join (select pg.*, false as usd_, pg.crc as monto from pg union all select pg.*, true, pg.usd from pg) p
        on p.sup = k.sup and p.usd_ = (k.mon = 'USD') and floor(p.monto) = k.entero
     where p.fp between k.fem - 15 and k.fem + 30 and abs(p.monto - k.esp) <= case when k.mon = 'CRC' then 1 else 0.01 end
  ),
  z as materialized (   -- ni la que ya calza con la foto de otro pago, ni dos pagos iguales a la misma distancia: esas no se unen solas
    select distinct p.sup
      from (select par.*, count(*) over (partition by par.cid, par.d, par.con_foto) as n, bool_or(par.con_foto) over (partition by par.cid) as otra_foto from par) p
     where not p.con_foto and not p.otra_foto and p.n = 1 and p.d <= 7
       and not exists (select 1 from public.fe_servicio_pago_descartes x where x.cash_movement_id = p.mov and x.comprobante_id = p.cid)
  ),
  -- las uniones de la app que tocan a esos proveedores: si hay que soltar una, va antes de unir (300)
  g as materialized (
    select m.supplier_id as sp, ep.supplier_id as sf
      from public.fe_pago_grupos g
      join public.cash_movements m on m.id = g.cash_movement_id
      join public.fe_comprobantes c on c.id = g.comprobante_id
      left join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo
     where g.vigente and g.origen = 'exacta_auto' and ep.supplier_id is distinct from m.supplier_id
  )
  select array_agg(x.sup) from (
    select z.sup from z
    union select g.sf from g join z on z.sup = g.sp where g.sf is not null
    union select g.sp from g join z on z.sup = g.sf where g.sp is not null) x;
$function$;
revoke all on function public._fe_exactas_proveedores_posibles(text) from public, anon, authenticated;
comment on function public._fe_exactas_proveedores_posibles(text) is
  'Mig 313. Proveedores con un pago libre y una factura libre que podrían ser pareja exacta (null = ninguno). Atajo de fe_pago_exactas_unir: decide qué se mira primero, nunca qué se une. Interna, solo lectura.';

-- ── 4. fe_pago_exacta_confirmar (264): lo mismo, mirando solo a su proveedor ──────────────────────────────────────────
create or replace function public.fe_pago_exacta_confirmar(p_movimiento uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_m   public.cash_movements%rowtype;
  v_par record;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman el cruce de un pago' using errcode = '42501';
  end if;
  if p_movimiento is null then
    raise exception 'fe_pago_exacta_confirmar: falta el pago' using errcode = '22023';
  end if;
  -- mismo candado que fe_pago_grupo_confirmar (207) y fe_servicio_pago_decidir (211)
  perform pg_advisory_xact_lock(hashtextextended('fe-pago:' || p_movimiento::text, 207));
  select m.* into v_m from public.cash_movements m where m.id = p_movimiento;
  if not found then
    raise exception 'fe_pago_exacta_confirmar: no existe ese pago' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_m.location_id) then
    raise exception 'Ese pago no es de tu local' using errcode = '42501';
  end if;
  -- 313: el cruce de las facturas de SU proveedor, no el de todo el local; la pareja sale de la misma _fe_pago_exactas
  select * into v_par from public._fe_pago_exactas(v_m.location_id, public._fe_conciliacion_proveedores(v_m.location_id, array[v_m.supplier_id])) x where x.movimiento = p_movimiento and x.tipo = 'exacta';
  if not found then
    raise exception 'Ese pago ya no tiene una factura electrónica exacta (ya se unió, cambió, hay otro pago igual o hay que revisarlo a mano)' using errcode = '22023';
  end if;
  -- la FE no puede quedar en dos pagos (dos confirmaciones a la vez de pagos distintos)
  perform pg_advisory_xact_lock(hashtextextended('fe-comp:' || v_par.comprobante::text, 264));
  if exists (select 1 from public.fe_pago_grupos g where g.vigente and g.comprobante_id = v_par.comprobante) then
    raise exception 'Esa factura ya está en otro pago' using errcode = '22023';
  end if;
  insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
  values (p_movimiento, v_par.comprobante, v_m.location_id, v_uid, v_rol, 'Pareja exacta 1 a 1 (mig 264)', 'exacta_264');
  return jsonb_build_object('resultado', 'confirmado', 'n', 1, 'comprobante', v_par.comprobante,
                            'suma', v_par.esperado, 'diferencia', v_par.monto - v_par.esperado);
end;
$function$;
comment on function public.fe_pago_exacta_confirmar(uuid) is
  'Mig 264 + 313. Une el pago con SU pareja exacta 1 a 1 (la de _fe_pago_exactas, recalculada adentro solo con el cruce de su proveedor): una fila de fe_pago_grupos con origen exacta_264. No cambia el pago (ni monto ni estado). Se deshace con fe_pago_grupo_deshacer. Owner, contador y manager de su local.';

-- ── 5. fe_pago_exactas_unir (300): la vuelta que une no lee todo el cruce ─────────────────────────────────────────────
create or replace function public.fe_pago_exactas_unir(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
set lock_timeout = '1s'
as $function$
declare
  c_candado constant bigint := hashtextextended('fe-exactas-solas', 300);
  v_conc  jsonb;
  v_provs uuid[];   -- 313
  v_parte jsonb;    -- 313: el cruce de esos proveedores
  v_soltar jsonb;
  v_unir  jsonb;
  v_unidas integer := 0;
  v_soltadas integer := 0;
  v_error text;
  v_n     integer;
  r       record;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  begin
    -- lo pesado (qué hacer) se calcula antes de tomar ninguna fila
    -- 313: primero, solo los proveedores donde puede haber algo por unir. Si ahí hay trabajo se hace sin leer todo el cruce
    -- (esta llamada contesta «releer» y lo leído se tiraría). Lo que esto no vea lo ve la lectura completa de abajo, como antes
    v_provs := public._fe_exactas_proveedores_posibles(p_local);
    if cardinality(v_provs) <= 4 then   -- lo normal (en prod, 24-dic: 3). Con muchos, mirar la parte cuesta casi como mirar todo
      v_parte := public._fe_conciliacion_proveedores(p_local, v_provs);
      select jsonb_agg(x) into v_soltar
        from (select s.* from public._fe_exactas_por_soltar(p_local, v_parte) s join public.fe_pago_grupos g on g.id = s.grupo
               where s.motivo <> 'factura_con_foto'   -- los otros motivos salen de las tablas; este, del cruce, y solo se sabe entero de estas:
                  or g.comprobante_id in (select (e ->> 'id')::uuid from jsonb_array_elements(v_parte -> 'comprobantes') e)
               limit 100) x;
      if v_soltar is null then
        select jsonb_agg(x) into v_unir from (select * from public._fe_exactas_por_unir(p_local, v_parte) limit 100) x;
      end if;
    end if;
    if v_soltar is null and v_unir is null then
      v_conc := public.fe_conciliacion(p_local, 120);
      select jsonb_agg(x) into v_soltar from (select * from public._fe_exactas_por_soltar(p_local, v_conc) limit 100) x;
      if v_soltar is null then   -- si hay que soltar, las parejas van a cambiar: se unen en la próxima llamada
        select jsonb_agg(x) into v_unir from (select * from public._fe_exactas_por_unir(p_local, v_conc) limit 100) x;
      end if;
    end if;
    if v_soltar is not null or v_unir is not null then
      -- una corrida a la vez; si hubo que esperar, lo leído ya es viejo: se vuelve a llamar
      if not pg_try_advisory_xact_lock(c_candado) then
        perform pg_advisory_xact_lock(c_candado);
        return jsonb_build_object('releer', true, 'unidas', 0, 'soltadas_ahora', 0);
      end if;
      -- cada fila tomada dura lo que tarda este bucle (no se relee el cruce). Nada espera a Caja: skip locked
      for r in select x.grupo, x.movimiento, x.motivo from jsonb_to_recordset(coalesce(v_soltar, '[]')) x(grupo bigint, movimiento uuid, motivo text) loop
        -- el candado de confirmar y deshacer (207, 264): si alguien está con ese pago, queda para la próxima
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-pago:' || r.movimiento::text, 207));
        perform 1 from public.fe_pago_grupos g where g.id = r.grupo and g.vigente for update skip locked;
        continue when not found;
        update public.fe_pago_grupos g set vigente = false, deshecho_en = now(), motivo_suelta = r.motivo where g.id = r.grupo;
        v_soltadas := v_soltadas + 1;
      end loop;
      for r in select x.* from jsonb_to_recordset(coalesce(v_unir, '[]')) x(movimiento uuid, comprobante uuid, location_id text, moneda text, monto numeric) loop
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-pago:' || r.movimiento::text, 207));
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-comp:' || r.comprobante::text, 264));
        -- lo mismo que toma la FK del insert, pero sin esperar: si Caja lo está borrando o cambiando, se saltea
        perform 1 from public.cash_movements m where m.id = r.movimiento for key share skip locked;
        continue when not found;
        begin
          -- con el candado puesto, todo de nuevo contra lo que hay AHORA (lo leído puede tener un segundo)
          insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
          select m.id, c.id, m.location_id, null, 'app', 'La unió la app: pareja exacta 1 a 1 (mig 300)', 'exacta_auto'
            from public.cash_movements m
            join public.fe_comprobantes c on c.id = r.comprobante
            join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo and ep.supplier_id = m.supplier_id
           where m.id = r.movimiento and m.status is distinct from 'rechazado' and m.location_id = r.location_id
             and abs(case when r.moneda = 'USD' then m.amount_usd else m.amount_crc end) = r.monto
             and not exists (select 1 from public.fe_pago_grupos g where g.vigente and (g.cash_movement_id = m.id or g.comprobante_id = c.id))
             and not exists (select 1 from public.fe_exacta_no_sola n where n.comprobante_id = c.id);
          get diagnostics v_n = row_count;
          v_unidas := v_unidas + v_n;
        exception when unique_violation or foreign_key_violation then
          null;   -- otro la unió en este instante: queda como está
        end;
      end loop;
      if v_soltadas + v_unidas > 0 then
        return jsonb_build_object('releer', true, 'unidas', v_unidas, 'soltadas_ahora', v_soltadas);
      end if;
    end if;
  exception when others then
    -- la pantalla no se queda sin cruce ni sin avisos porque no se pudo escribir (se deshace lo de este bloque)
    v_error := sqlstate; v_unidas := 0; v_soltadas := 0;
    v_conc := null;
  end;
  -- 313: sin lectura completa todavía (falló, o nada de lo parcial se pudo escribir): la de siempre
  v_conc := coalesce(v_conc, public.fe_conciliacion(p_local, 120));
  return public._fe_pago_exactas_json(p_local, v_conc)
         || jsonb_build_object('cruce', v_conc, 'unidas', 0, 'soltadas_ahora', 0, 'error_unir', v_error);
end;
$function$;
comment on function public.fe_pago_exactas_unir(text) is
  'Mig 300 + 313. La que llaman Caja → Pendientes y el Cruce al abrir: si no hay nada que hacer, devuelve lo mismo que fe_pago_exactas con el cruce, más error_unir. Si hay, suelta las uniones de la app que dejaron de ser ciertas o une hasta 100 pagos con su factura exacta 1 a 1 (origen exacta_auto, sin persona) y devuelve { releer: true, unidas, soltadas_ahora }: hay que llamarla otra vez; esa vuelta mira solo los proveedores con algo posible (313). No cambia ningún pago. Idempotente. Owner, contador y manager; escribe solo en locales asignados.';

-- ── 6. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella313$
declare f text;
begin
  foreach f in array array['public._fe_conciliacion_de(text,integer,uuid[],uuid[])', 'public._fe_conciliacion_proveedores(text,uuid[])',
                           'public._fe_exactas_proveedores_posibles(text)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '313: % quedó abierta', f;
    end if;
  end loop;
  foreach f in array array['public.fe_pago_exacta_confirmar(uuid)', 'public.fe_pago_exactas_unir(text)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '313: % quedó con otros permisos', f;
    end if;
  end loop;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure)
     is distinct from '7d8d2d4acc86b578799a6570f55d6263' then
    raise exception '313: fe_conciliacion cambió y no tenía que cambiar';
  end if;
end
$huella313$;

commit;
