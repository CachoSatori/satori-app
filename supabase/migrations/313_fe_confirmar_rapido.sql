-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 313 · Confirmar un pago contra su factura ya no recalcula todo el cruce (E15)        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge (desde el 6-ene). Entra por merge → Branching.
--
-- SÍNTOMA (prod, 21-dic): 8 de 14 «Confirmar» cortados a los 8 s.
-- CAUSA: fe_pago_exacta_confirmar (264) lee fe_conciliacion(local, 120), o sea TODO el cruce del local, para quedarse con UNA
--   pareja. No es espera de candados ni de disco: es procesador (~70 ms de armar el plan de ~60 CTE + ~180 ms de cruce, en calma,
--   y crece con el historial). Con 14 juntas en una base de 2 procesadores, cada una espera a las demás y pasa el tope. Ningún
--   índice lo arregla: el tiempo está repartido entre todas las partes.
-- ARREGLO: el mismo cruce, solo con las facturas y las fotos que pueden tocar a ese proveedor.
--   1. _fe_conciliacion_de(local, días, facturas, fotos): fe_conciliacion con DOS filtros más. No se escribe a mano: la arma esta
--      migración a partir de la función viva (con guarda md5), así las reglas son las mismas letra por letra.
--   2. _fe_conciliacion_proveedores(local, proveedores): elige esas facturas y fotos, y devuelve el cruce de esos proveedores.
--      Red: si algún día alguien cambia fe_conciliacion y no rehace la 1, contesta la lectura completa: lento, nunca distinto.
--   3. fe_pago_exacta_confirmar: igual que antes, con (2) en lugar del cruce entero. Mismos candados, mensajes y permisos.
-- POR QUÉ DA LO MISMO: una factura se cruza con una foto por cédula, por clave o a mano. (2) trae todas las facturas de las
--   cédulas del proveedor, todas las fotos que podrían tocarlas y las facturas que ya tomaron esas fotos; lo demás no participa.
--   La asignación de parejas (_fe_pago_exactas) es por proveedor y local. Lo prueba 313_equivalencia.py, vieja contra nueva.
-- fe_pago_exactas_unir (300) NO se toca: lee el cruce una vez por apertura, dos si hay algo por unir, y esa lectura es la que muestra la
--   pantalla. Se probó mirar antes solo los proveedores con algo posible: ahorra poco cuando hay algo y encarece lo de todos los días.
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
      ('public.fe_pago_exacta_confirmar(uuid)',       '26fe4cc0fe72043bdc8ac5c673e14ffa')) x(fn, md5) loop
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
              and p.proname in ('_fe_conciliacion_de', '_fe_conciliacion_proveedores')) then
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

-- ── 3. fe_pago_exacta_confirmar (264): lo mismo, mirando solo a su proveedor ──────────────────────────────────────────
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

-- ── 4. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella313$
declare f text;
begin
  foreach f in array array['public._fe_conciliacion_de(text,integer,uuid[],uuid[])', 'public._fe_conciliacion_proveedores(text,uuid[])'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '313: % quedó abierta', f;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.fe_pago_exacta_confirmar(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.fe_pago_exacta_confirmar(uuid)', 'execute') then
    raise exception '313: fe_pago_exacta_confirmar quedó con otros permisos';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure)
     is distinct from '7d8d2d4acc86b578799a6570f55d6263' then
    raise exception '313: fe_conciliacion cambió y no tenía que cambiar';
  end if;
end
$huella313$;

commit;
