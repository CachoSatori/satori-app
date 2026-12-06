-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 226 · Cruce «exacta»: guarda de emisor y moneda, método guardado, gemelas y 318       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Cola #39 (era la «223» reservada: la 224 entró a prod el 4-dic y Branching rechaza una versión menor que la última
-- aplicada, R16 → va como 226; la 225 es del ítem 40 PR-A). Contrato C-1 de SPEC-flujo-compras-stock (§2.7, §3.1).
-- Decisiones del dueño: D-G21-1 (gemelas de pedidos fijos con exacta exclusiva: se cruzan de a pares, con un toque,
-- nunca solas) · D-G21-3 (con «exacta por confirmar» y foto con líneas, la foto se reemplaza YA).
--
--   · 316 / I10 · `fe_cruce_resolver` exige que la recepción sea del MISMO emisor (cédula leída de la foto o la del
--     proveedor del pago, como `fe_conciliacion`) y de la MISMA moneda. Una foto sin cédula conocida no es «de otro
--     emisor»: se puede elegir (como hoy). El esperado sale de `_fe_notas` (lo mismo que muestra el cruce: notas por
--     clave o consecutivo, unidas a mano; «sustituye» y «sin efecto» no restan), no de `ref_clave`.
--   · 317 · toda confirmación guarda su método en `fe_cruces.metodo`: `exacta` si se tocó la pareja que el cruce
--     proponía como «exacta por confirmar» (lo decide la base mirando `fe_conciliacion`, no la pantalla), `exacta_lote`
--     las dos gemelas de un toque, `manual` lo demás. Las filas viejas quedan `manual` (eran todas `manual`).
--   · D-G21-1 · gemelas = dos facturas «para revisar» del mismo emisor, local y moneda, mismo total (≤ ₡1 / 0,01), a 7
--     días o menos y las MISMAS líneas (sin referencia entre ellas), sin una tercera igual; cada una con UNA candidata
--     exacta y esa recepción exacta solo de ella. `fe_cruce_gemelas(local)` las lista; `fe_cruce_gemelas_confirmar`
--     cruza las dos en una transacción (o ninguna). Elegir sola la recepción exacta de una gemela se rechaza.
--   · 318 / I3 · `inv_compras_sincronizar` trata «exacta por confirmar» como cruzada: la foto con líneas queda
--     «reemplazado» (fe_llego) y cuenta solo la FE; si después se elige otra recepción, la foto vuelve sola (fe_descruzada).
-- NO toca `fe_conciliacion` (ni su salida ni su cuerpo: la guarda md5 de la 225 sigue valiendo), `_fe_notas`,
-- `fe_cruce_deshacer`, Caja ni `cash_movements` (ninguna función de acá los escribe), sagrados ni el corte FE.
-- Guarda (R13): md5 sin espacios de los cuerpos vivos leídos en PROD en solo lectura el 5-dic (ledger 224), iguales a
-- los del repo. Vuelta atrás: scripts/sql/226_rollback.sql. Pruebas y P2: scripts/sql/226_pruebas.py.
-- PASE: docs/pases/PASE-226-cruce-exacta.md.

-- ── 0. Guarda: cuerpos vivos = 209 (resolver), 218 (sincronizar), 216 (conciliación); lo nuevo no existe ──────────
do $guarda226$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or to_regprocedure('public.fe_corte_historico()') is null
     or to_regprocedure('public._inv_llave(text,text,text,text)') is null or to_regprocedure('public._inv_unidad(text,text)') is null then
    raise exception '226: falta _fe_notas (212), fe_corte_historico (209) o _inv_llave / _inv_unidad (208): se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_cruce_aplicar(uuid,text,uuid,integer,text,text)') is not null
     or to_regprocedure('public._fe_gemelas(jsonb)') is not null
     or to_regprocedure('public.fe_cruce_gemelas(text)') is not null
     or to_regprocedure('public.fe_cruce_gemelas_confirmar(uuid,uuid,integer,uuid,uuid,integer)') is not null then
    raise exception '226: algo de la 226 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_cruce_resolver(uuid,text,uuid,integer,text)'::regprocedure) is distinct from '990617c8bb9205b18d86a4fb67946502' then
    raise exception '226: public.fe_cruce_resolver no es la de la 209 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_compras_sincronizar(text)'::regprocedure) is distinct from '529f1a3083fe8b1e85f24e8eb576bb4b' then
    raise exception '226: public.inv_compras_sincronizar no es la de la 218 (md5 distinto): se para sin tocar nada';
  end if;
  -- se lee su salida (estado, document_id, indice, candidatos con «exacta»): tiene que ser la de la 216
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '1d361f8a4ca16ba4135749c265276678' then
    raise exception '226: public.fe_conciliacion no es la de la 216 (md5 distinto): se para sin tocar nada';
  end if;
  if exists (select 1 from public.fe_cruces where metodo <> 'manual') then
    raise exception '226: fe_cruces tiene filas con un método distinto de manual: se para sin tocar nada';
  end if;
end
$guarda226$;

-- ── 1. fe_cruces.metodo: + exacta y exacta_lote (317) ─────────────────────────────────────────────────────────────
alter table public.fe_cruces drop constraint fe_cruces_metodo_check;
alter table public.fe_cruces add constraint fe_cruces_metodo_check
  check (metodo in ('clave', 'cedula_total_fecha', 'manual', 'exacta', 'exacta_lote'));
comment on column public.fe_cruces.metodo is
  'Mig 226 (317). Cómo se confirmó: manual (elegida a mano) · exacta (un toque sobre la pareja que el cruce proponía como «exacta por confirmar»; lo decide la base) · exacta_lote (las dos gemelas de un pedido fijo, de un toque, D-G21-1). Filas anteriores a la 226: manual.';

-- ── 2. Gemelas (D-G21-1): pares sobre la salida de fe_conciliacion ─────────────────────────────────────────────────
-- Interna (sin security definer: la llaman solo funciones security definer). Una fila por par, a < b.
create function public._fe_gemelas(p_conc jsonb)
returns table (a uuid, doc_a uuid, idx_a integer, b uuid, doc_b uuid, idx_b integer)
language sql
stable
set search_path = public, pg_temp
as $function$
  with
  comp as (
    select (c ->> 'id')::uuid as id, c ->> 'estado' as estado, coalesce(c ->> 'motivo', '') as motivo,
           regexp_replace(coalesce(c ->> 'emisor_cedula', ''), '\D', '', 'g') as ced, c ->> 'location_id' as el,
           c ->> 'moneda' as mon, coalesce((c ->> 'total')::numeric, 0) as total, (c ->> 'fecha_emision')::date as f_em,
           coalesce(c -> 'candidatos', '[]'::jsonb) as cands
      from jsonb_array_elements(coalesce(p_conc -> 'comprobantes', '[]'::jsonb)) c
     where c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra')
       and c ->> 'estado' not in ('excluida', 'rechazada_hacienda', 'anulada_nc', 'descartada')
  ),
  -- candidatas exactas de cada factura «para revisar» (las que muestra el cruce)
  ex as (
    select comp.id as cid, (k ->> 'document_id')::uuid as doc, (k ->> 'indice')::integer as idx
      from comp cross join lateral jsonb_array_elements(comp.cands) k
     where comp.estado = 'para_revisar' and (k ->> 'exacta')::boolean
  ),
  exf as (select cid, count(*) as n, min(doc::text)::uuid as doc, min(idx) as idx from ex group by cid),
  exd as (select doc, idx, count(*) as n from ex group by doc, idx),
  -- mismo emisor, local y moneda; mismo total; a 7 días o menos (la ronda 2 de la 216)
  p0 as (
    select x.id as a, y.id as b
      from comp x join comp y on y.id <> x.id and y.ced = x.ced and y.el is not distinct from x.el and y.mon = x.mon
                              and abs(y.total - x.total) <= case when x.mon = 'CRC' then 1 else 0.01 end
                              and abs(y.f_em - x.f_em) <= 7
     where x.ced <> ''
  ),
  firma as (
    select l.comprobante_id as cid,
           md5(string_agg(public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
                          || '×' || coalesce(trim_scale(l.cantidad)::text, '-'), '|'
                          order by public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
                                   || '×' || coalesce(trim_scale(l.cantidad)::text, '-'))) as firma
      from public.fe_lineas l
     where l.comprobante_id in (select p0.a from p0)
     group by l.comprobante_id
  ),
  -- gemela = mismas líneas y ninguna referencia entre las dos (una referencia es refacturación, no pedido fijo)
  gem as (
    select p0.a, p0.b
      from p0 join firma fa on fa.cid = p0.a join firma fb on fb.cid = p0.b and fb.firma = fa.firma
     -- (ronda 2) UNA sola guarda para los dos sentidos: cualquiera de las dos que mencione a la otra
     where not exists (select 1 from public.fe_referencias r join public.fe_comprobantes g on g.id in (p0.a, p0.b) and g.id <> r.comprobante_id
                        where r.comprobante_id in (p0.a, p0.b) and (r.clave_ref = g.clave or r.consecutivo_ref = g.consecutivo))
  ),
  gn as (select a, count(*) as n from gem group by a)
  select x.id, ea.doc, ea.idx, y.id, eb.doc, eb.idx
    from gem g
    join comp x on x.id = g.a and x.estado = 'para_revisar' and x.motivo not like '¿Reemplaza%'
    join comp y on y.id = g.b and y.estado = 'para_revisar' and y.motivo not like '¿Reemplaza%'
    join gn na on na.a = g.a and na.n = 1          -- de a pares: sin una tercera igual
    join gn nb on nb.a = g.b and nb.n = 1
    join exf ea on ea.cid = g.a and ea.n = 1       -- una sola exacta cada una…
    join exf eb on eb.cid = g.b and eb.n = 1
    join exd da on da.doc = ea.doc and da.idx = ea.idx and da.n = 1   -- …y exacta solo de ella
    join exd db on db.doc = eb.doc and db.idx = eb.idx and db.n = 1
   where g.a < g.b and (ea.doc, ea.idx) is distinct from (eb.doc, eb.idx)
$function$;
revoke all on function public._fe_gemelas(jsonb) from public, anon, authenticated;
comment on function public._fe_gemelas(jsonb) is
  'Mig 226 (D-G21-1). Pares de gemelas (pedido fijo: mismo emisor, local, moneda, total y líneas a ≤ 7 días, sin referencia entre ellas ni una tercera igual), cada una con UNA recepción exacta que es exacta solo de ella. Lee la salida de fe_conciliacion. Interna.';

-- ── 3. El cruce a mano, con las guardas nuevas (cuerpo de la 209 + lo marcado «226») ───────────────────────────────
-- p_metodo: null = lo decide la base (exacta / manual; rechaza la exacta de una gemela sola) · 'exacta_lote' = lo
-- llama fe_cruce_gemelas_confirmar después de validar el par. Interna: la llaman fe_cruce_resolver y
-- fe_cruce_gemelas_confirmar (security definer); nadie más la ejecuta.
create function public._fe_cruce_aplicar(p_comprobante_id uuid, p_decision text, p_document_id uuid, p_indice integer,
                                         p_nota text, p_metodo text)
returns jsonb
language plpgsql
volatile
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  v_c     record;
  v_el    text;
  v_clase text;
  v_doc   record;
  v_el_d  jsonb;
  v_clave text;
  v_total numeric;
  v_esp   numeric;
  v_marg  numeric;
  v_est   text;
  v_prev  record;
  v_nota  text := nullif(btrim(left(p_nota, 500)), '');
  v_ced_d text;     -- 226
  v_ced_f text;     -- 226
  v_mon_d text;     -- 226
  v_met   text := 'manual';   -- 226
  v_conc  jsonb;    -- 226
  v_fx    jsonb;    -- 226
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;   -- 226
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager resuelven el cruce' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('elegir', 'descartar') then
    raise exception 'fe_cruce_resolver: decisión inválida' using errcode = '22023';
  end if;
  if p_metodo is not null and (p_metodo <> 'exacta_lote' or p_decision <> 'elegir') then   -- 226
    raise exception 'fe_cruce_resolver: método inválido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-cruce:' || coalesce(p_comprobante_id::text, ''), 207));

  select c.* into v_c from public.fe_comprobantes c where c.id = p_comprobante_id;
  if not found then
    raise exception 'fe_cruce_resolver: no existe ese comprobante' using errcode = '22023';
  end if;
  -- 209: un histórico (emitido antes del corte) solo cuenta para precios y costos
  if coalesce(v_c.fecha_emision, v_c.recibido_en) < public.fe_corte_historico() then
    raise exception 'Ese comprobante es histórico (anterior al corte): solo cuenta para precios y costos, no se cruza' using errcode = '22023';
  end if;
  select coalesce(case when k.clase = 'otro_local' then k.location_destino end, v_c.location_id), coalesce(k.clase, 'normal')
    into v_el, v_clase
    from (select 1) u left join public.fe_clasificaciones k on k.comprobante_id = v_c.id and k.vigente;
  if not public._fe_puede_local(v_el) or (v_el is null and v_rol = 'manager') then
    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';
  end if;
  if v_c.tipo not in ('factura', 'tiquete', 'factura_compra') then
    raise exception 'fe_cruce_resolver: solo facturas (las notas se unen solas a su factura)' using errcode = '22023';
  end if;
  if v_clase in ('otra_empresa', 'personal') then
    raise exception 'fe_cruce_resolver: el comprobante está reclasificado fuera de este negocio' using errcode = '22023';
  end if;

  if p_decision = 'descartar' then
    if v_nota is null then
      raise exception 'Para descartar hace falta una nota (por qué no hay recepción)' using errcode = '22023';
    end if;
    v_est := 'descartada';
  else
    if p_document_id is null then
      raise exception 'fe_cruce_resolver: falta la recepción elegida' using errcode = '22023';
    end if;
    select d.* into v_doc from public.documents d where d.id = p_document_id;
    if not found or not (v_doc.estado = 'nuevo' or (v_doc.estado = 'procesado' and v_doc.linked_movement_id is not null)) then
      raise exception 'Esa recepción no está vigente en la Bandeja' using errcode = '22023';
    end if;
    v_el_d := case when jsonb_typeof(v_doc.raw_json -> 'documentos') = 'array' then v_doc.raw_json -> 'documentos' -> coalesce(p_indice, 0)
                   when coalesce(p_indice, 0) = 0 then coalesce(v_doc.raw_json, '{}'::jsonb) end;
    if v_el_d is null then
      raise exception 'fe_cruce_resolver: esa foto no tiene una factura en esa posición' using errcode = '22023';
    end if;
    if v_doc.linked_movement_id is not null and v_el is not null
       and (select m.location_id from public.cash_movements m where m.id = v_doc.linked_movement_id) is distinct from v_el then
      raise exception 'Esa recepción es de otro local' using errcode = '22023';
    end if;
    -- 226 (316, I10): mismo emisor y misma moneda. La cédula de la foto es la leída o, si no trae, la del proveedor del
    -- pago (cuando tiene UN solo emisor vinculado), igual que fe_conciliacion; sin cédula conocida no es «de otro emisor»
    v_ced_f := nullif(regexp_replace(coalesce(v_c.emisor_cedula, ''), '\D', '', 'g'), '');
    v_ced_d := coalesce(nullif(regexp_replace(coalesce(v_el_d ->> 'proveedor_cedula', ''), '\D', '', 'g'), ''),
                        (select min(ep.cedula) from public.fe_emisor_proveedor ep
                          where ep.activo and ep.supplier_id = (select m.supplier_id from public.cash_movements m where m.id = v_doc.linked_movement_id)
                         having count(*) = 1));
    if v_ced_d is not null and v_ced_f is not null and regexp_replace(v_ced_d, '\D', '', 'g') <> v_ced_f then
      raise exception 'Esa recepción es de otro proveedor (otra cédula): no se une a esta factura' using errcode = '22023';
    end if;
    v_mon_d := upper(coalesce(nullif(btrim(v_el_d ->> 'moneda'), ''), 'CRC'));
    if v_mon_d is distinct from v_c.moneda then
      raise exception 'Esa recepción está en otra moneda (%): no se une a esta factura (%)', v_mon_d, v_c.moneda using errcode = '22023';
    end if;
    v_clave := nullif(btrim(coalesce(v_el_d ->> 'clave_fe', case when coalesce(p_indice, 0) = 0 then v_doc.clave_fe end, '')), '');
    if v_clave is not null and v_clave <> v_c.clave
       and exists (select 1 from public.fe_comprobantes x where x.clave = v_clave) then
      raise exception 'Esa recepción tiene la clave de otra factura electrónica que ya llegó' using errcode = '22023';
    end if;
    if exists (select 1 from public.fe_cruces x where x.vigente and x.decision = 'elegir' and x.document_id = p_document_id
                 and x.indice_documento = coalesce(p_indice, 0) and x.comprobante_id <> p_comprobante_id) then
      raise exception 'Esa recepción ya la eligieron para otra factura' using errcode = '22023';
    end if;
    v_total := public.fe_num(v_el_d ->> 'total');
    -- 226: el esperado es el del cruce: factura ± sus notas unidas por _fe_notas (clave o consecutivo, mismo emisor,
    -- moneda y local, o a mano); «sustituye» y «sin efecto» no cuentan (fe_conciliacion, CTE aj)
    select coalesce(v_c.total_comprobante, 0)
           + coalesce(sum(case when x.efecto in ('sustituye', 'sin_efecto') then 0
                               when x.nota_tipo = 'nota_credito' then -coalesce(x.monto, 0) else coalesce(x.monto, 0) end), 0)
      into v_esp
      from public._fe_notas(null, null) x
     where x.factura_id = v_c.id and x.vinculo = 'unida';
    select greatest(abs(coalesce(v_c.total_comprobante, 0)) * coalesce(g.margen_pct, 1) / 100,
                    coalesce(g.margen_min, case when v_c.moneda = 'CRC' then 100 else 1 end))
      into v_marg
      from (select 1) u
      left join public.fe_emisor_proveedor ep on ep.cedula = v_c.emisor_cedula and ep.activo
      left join public.proveedor_compras_config g on g.supplier_id = ep.supplier_id and g.location_id = v_el;
    v_est := case when v_total is not null and abs(v_total - v_esp) <= v_marg then 'conciliada' else 'montos_distintos' end;
    -- 226 (317, D-G21-1): el método lo decide la base mirando el cruce de ahora (la misma ventana que la pantalla; 400
    -- días si la factura es más vieja): la pareja «exacta por confirmar» → exacta; la exacta de una gemela, sola → no
    if p_metodo is null then
      v_conc := public.fe_conciliacion(v_el, case when v_hoy - coalesce((v_c.fecha_emision at time zone 'America/Costa_Rica')::date,
                                                                          (v_c.recibido_en at time zone 'America/Costa_Rica')::date) > 75
                                                  then 400 else 120 end);
      select c into v_fx from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
       where c ->> 'id' = p_comprobante_id::text;
      if v_fx ->> 'estado' = 'exacta_por_confirmar' and v_fx ->> 'document_id' = p_document_id::text
         and (v_fx ->> 'indice')::integer = coalesce(p_indice, 0) then
        v_met := 'exacta';
      elsif exists (select 1 from public._fe_gemelas(v_conc) g
                     where (g.a = p_comprobante_id and g.doc_a = p_document_id and g.idx_a = coalesce(p_indice, 0))
                        or (g.b = p_comprobante_id and g.doc_b = p_document_id and g.idx_b = coalesce(p_indice, 0))) then
        raise exception 'Es un pedido repetido: esta factura tiene una gemela (mismo total y mismas líneas). Se cruzan las dos juntas con «Cruzar las dos»' using errcode = '22023';
      end if;
    else
      v_met := p_metodo;
    end if;
  end if;

  select x.* into v_prev from public.fe_cruces x where x.comprobante_id = p_comprobante_id and x.vigente for update;
  if found and v_prev.decision = p_decision and v_prev.document_id is not distinct from (case when p_decision = 'elegir' then p_document_id end)
     and v_prev.indice_documento = (case when p_decision = 'elegir' then coalesce(p_indice, 0) else 0 end)
     and v_prev.nota is not distinct from v_nota then
    return jsonb_build_object('resultado', 'ya_estaba', 'estado', v_prev.estado, 'diferencia', v_prev.diferencia, 'metodo', v_prev.metodo);
  end if;
  if found then
    update public.fe_cruces x set vigente = false, reemplazado_por = v_uid, reemplazado_en = now() where x.id = v_prev.id;
  end if;
  insert into public.fe_cruces (comprobante_id, location_id, document_id, indice_documento, metodo, decision, estado,
                                diferencia, nota, resuelto_por, resuelto_rol)
  values (p_comprobante_id, v_el, case when p_decision = 'elegir' then p_document_id end,
          case when p_decision = 'elegir' then coalesce(p_indice, 0) else 0 end, v_met, p_decision, v_est,   -- 226: v_met
          case when p_decision = 'elegir' and v_total is not null then v_total - v_esp end, v_nota, v_uid, v_rol);
  return jsonb_build_object('resultado', case when p_decision = 'elegir' then 'elegida' else 'descartada' end,
                            'estado', v_est, 'metodo', v_met,   -- 226
                            'diferencia', case when p_decision = 'elegir' and v_total is not null then v_total - v_esp end);
end;
$function$;
revoke all on function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text) from public, anon, authenticated;
comment on function public._fe_cruce_aplicar(uuid, text, uuid, integer, text, text) is
  'Mig 226. Cuerpo del cruce a mano (209) con la guarda de emisor y moneda (316), el esperado de _fe_notas y el método guardado (317): exacta / exacta_lote / manual. Interna.';

-- La firma pública no cambia (la pantalla la llama igual): ahora delega en _fe_cruce_aplicar
create or replace function public.fe_cruce_resolver(p_comprobante_id uuid, p_decision text, p_document_id uuid default null,
                                         p_indice integer default 0, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
begin
  return public._fe_cruce_aplicar(p_comprobante_id, p_decision, p_document_id, p_indice, p_nota, null);
end;
$function$;
revoke all on function public.fe_cruce_resolver(uuid, text, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.fe_cruce_resolver(uuid, text, uuid, integer, text) to authenticated;
comment on function public.fe_cruce_resolver(uuid, text, uuid, integer, text) is
  'Mig 226. «Es esta recepción» / «Descartar». Exige mismo emisor y moneda; guarda el método (exacta si era la pareja exacta por confirmar). La exacta de una gemela no se elige sola (fe_cruce_gemelas_confirmar).';

-- ── 4. Gemelas: lista y «Cruzar las dos» (D-G21-1) ──────────────────────────────────────────────────────────────
create function public.fe_cruce_gemelas(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_conc jsonb;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 120);   -- valida el local (42501 si no es tuyo); misma ventana que la pantalla
  return jsonb_build_object('pares', coalesce((select jsonb_agg(jsonb_build_object('a', g.a, 'documento_a', g.doc_a, 'indice_a', g.idx_a,
                                                                                    'b', g.b, 'documento_b', g.doc_b, 'indice_b', g.idx_b)
                                                            order by g.a, g.b)
                                                 from public._fe_gemelas(v_conc) g), '[]'::jsonb));
end;
$function$;
revoke all on function public.fe_cruce_gemelas(text) from public, anon, authenticated;
grant execute on function public.fe_cruce_gemelas(text) to authenticated;
comment on function public.fe_cruce_gemelas(text) is
  'Mig 226 (D-G21-1). Pares de gemelas con su recepción exacta cada una (últimos 120 días, como la pantalla). Solo lectura.';

create function public.fe_cruce_gemelas_confirmar(p_a uuid, p_documento_a uuid, p_indice_a integer,
                                                  p_b uuid, p_documento_b uuid, p_indice_b integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_el   text;
  v_conc jsonb;
  v_dias integer;
  v_ra   jsonb;
  v_rb   jsonb;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager resuelven el cruce' using errcode = '42501';
  end if;
  if p_a is null or p_b is null or p_a = p_b or p_documento_a is null or p_documento_b is null then
    raise exception 'fe_cruce_gemelas_confirmar: hacen falta dos facturas distintas con su recepción' using errcode = '22023';
  end if;
  -- los mismos candados que fe_cruce_resolver, en orden fijo (dos toques cruzados no se trancan)
  perform pg_advisory_xact_lock(hashtextextended('fe-cruce:' || least(p_a, p_b)::text, 207));
  perform pg_advisory_xact_lock(hashtextextended('fe-cruce:' || greatest(p_a, p_b)::text, 207));
  select coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id),
         case when max((now() at time zone 'America/Costa_Rica')::date
                       - coalesce((c.fecha_emision at time zone 'America/Costa_Rica')::date, (c.recibido_en at time zone 'America/Costa_Rica')::date))
                       over () > 75 then 400 else 120 end
    into v_el, v_dias
    from public.fe_comprobantes c left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
   where c.id in (p_a, p_b)
   order by c.id = p_a desc
   limit 1;
  if not found then
    raise exception 'fe_cruce_gemelas_confirmar: no existe esa factura' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_el) or (v_el is null and v_rol = 'manager') then
    raise exception 'Ese comprobante no es de tu local' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(v_el, v_dias);
  if not exists (select 1 from public._fe_gemelas(v_conc) g
                  where (g.a = p_a and g.doc_a = p_documento_a and g.idx_a = coalesce(p_indice_a, 0)
                         and g.b = p_b and g.doc_b = p_documento_b and g.idx_b = coalesce(p_indice_b, 0))
                     or (g.a = p_b and g.doc_a = p_documento_b and g.idx_a = coalesce(p_indice_b, 0)
                         and g.b = p_a and g.doc_b = p_documento_a and g.idx_b = coalesce(p_indice_a, 0))) then
    raise exception 'Ya no son gemelas con su recepción exacta cada una: actualizá y decidí de a una' using errcode = '22023';
  end if;
  -- Las dos o ninguna: cualquier rechazo de _fe_cruce_aplicar aborta la transacción entera. (Ronda 2: se sacó el chequeo
  -- «las dos conciliadas», inalcanzable: una candidata del cruce ya está dentro del margen del proveedor contra el esperado
  -- de _fe_notas, y _fe_cruce_aplicar usa ese mismo margen y ese mismo esperado; «montos distintos» no puede salir.)
  v_ra := public._fe_cruce_aplicar(p_a, 'elegir', p_documento_a, coalesce(p_indice_a, 0), null, 'exacta_lote');
  v_rb := public._fe_cruce_aplicar(p_b, 'elegir', p_documento_b, coalesce(p_indice_b, 0), null, 'exacta_lote');
  return jsonb_build_object('resultado', 'elegidas', 'a', v_ra, 'b', v_rb);
end;
$function$;
revoke all on function public.fe_cruce_gemelas_confirmar(uuid, uuid, integer, uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.fe_cruce_gemelas_confirmar(uuid, uuid, integer, uuid, uuid, integer) to authenticated;
comment on function public.fe_cruce_gemelas_confirmar(uuid, uuid, integer, uuid, uuid, integer) is
  'Mig 226 (D-G21-1). «Cruzar las dos»: valida el par contra el cruce de ahora y guarda las dos decisiones (exacta_lote) en una transacción, o ninguna.';

-- ── 5. inv_compras_sincronizar: cuerpo de la 218 + el cambio marcado «226» (318, D-G21-3) ─────────────────────────
create or replace function public.inv_compras_sincronizar(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_loc  text;
  r      record;
  v_cant numeric;
  v_cost numeric;
  v_crc  numeric;
  v_ult  numeric;
  v_est  text;
  v_key  text;
  v_keys text[];
  v_conc jsonb;
  v_n    int;
  v_n2   int;
  v_ins  int := 0;
  v_rem  int := 0;
  v_conf int := 0;
  v_rev  int := 0;
  v_cero int := 0;   -- 211 (hallazgo 265)
  v_anul jsonb;      -- 212: factura anulada del todo → «…<clave de la nota>»
  v_dev  jsonb;      -- 212: «nota:línea» de una devolución que calza → tope (cantidad de la nota)
  v_tope numeric;    -- 212
  v_anu  int := 0;   -- 212
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  -- 212 (D3, D4, D7): qué facturas quedaron anuladas por sus notas y qué líneas de NC son devolución, de TODAS las notas
  -- cargadas (unidas o de facturas históricas); UNA llamada a _fe_notas para todos los locales
  with n as materialized (
    select * from public._fe_notas(null, null) x where x.vinculo in ('unida', 'historica')
  )
  select coalesce((select jsonb_object_agg(a.factura_id::text, a.clave_fin)
                     from (select distinct on (n.factura_id) n.factura_id, right(n.nota_clave, 10) as clave_fin from n
                            where n.efecto = 'anula' order by n.factura_id, n.nota_recibido desc, n.nota_id) a), '{}'::jsonb),
         coalesce((select jsonb_object_agg(n.nota_id::text || ':' || (l ->> 'linea'), (l ->> 'tope')::numeric)
                     from n cross join lateral jsonb_array_elements(coalesce(n.lineas, '[]'::jsonb)) l
                    where n.efecto = 'devolucion' and n.nota_tipo = 'nota_credito' and (l ->> 'calza')::boolean
                      and (l ->> 'tope')::numeric > 0), '{}'::jsonb)
    into v_anul, v_dev;
  for v_loc in select l.id from public.locations l
                where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id) order by l.id loop
    perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || v_loc, 208));
    v_keys := '{}';
    for r in
      -- 210: la llave se calcula UNA vez por línea (CTE materializada), solo de los proveedores con alguna regla vigente
      -- en el local, y recién después se cruza con la regla por (proveedor, llave). Antes el plan la calculaba por cada
      -- par (regla × línea del mismo proveedor): con 33 reglas de un proveedor de ~2900 líneas eran ~95 000 llamadas y
      -- pasaba el statement_timeout (8 s) del rol authenticated. Mismas filas, mismas columnas, mismo orden.
      with lin as materialized (
        select c.id as cid, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.emisor_cedula, c.fecha_emision,
               (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
               l.numero_linea, l.cantidad, l.unidad, l.unidad_comercial,
               coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
               coalesce(l.impuesto_neto, l.impuesto_monto, 0) as imp,
               public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave
          from public.fe_comprobantes_pl c
          join public.fe_lineas l on l.comprobante_id = c.id
         where c.location_id = v_loc and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito')
           and c.emisor_cedula is not null
           and c.fecha_emision is not null   -- 211 (M2): una FE sin fecha no genera movimiento ni tumba el local (inv_cola.sin_fecha)
           and c.emisor_cedula in (select p.proveedor from public.inv_linea_producto p where p.vigente and p.location_id = v_loc)
           and l.cantidad > 0 and coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) > 0
      )
      select lin.cid, lin.clave, lin.tipo, lin.moneda, lin.tipo_cambio, lin.emisor_cedula, lin.fecha,
             (select x.emisor_nombre from public.fe_comprobantes x where x.id = lin.cid) as emisor_nombre,
             lin.numero_linea, lin.cantidad, lin.unidad, lin.unidad_comercial, lin.sub, lin.imp,
             rg.id as regla_id, rg.producto_id, rg.factor
        from lin
        join public.inv_linea_producto rg
          on rg.vigente and rg.location_id = v_loc and rg.proveedor = lin.emisor_cedula and rg.llave = lin.llave
       order by lin.fecha_emision, lin.clave, lin.numero_linea
    loop
      v_key := 'fe:' || r.clave || ':' || r.numero_linea || ':r' || r.regla_id;
      -- 212 (D3): compra de una factura anulada del todo por sus notas → sale del costo («reemplazado», con la nota) y
      -- no entra; vuelve sola («volvio») cuando deja de estar anulada (nota rechazada, reclasificada o decisión deshecha)
      if r.tipo <> 'nota_credito' and v_anul ? r.cid::text then
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'anulada_nc:' || (v_anul ->> r.cid::text),
               estado_por = v_uid, estado_en = now()
         where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';
        get diagnostics v_n = row_count;
        v_anu := v_anu + v_n;
        continue;
      end if;
      v_cant := r.cantidad * r.factor;
      v_cost := round(r.sub / v_cant, 6);
      -- 212 (D4): una línea de NC mueve stock SOLO si es devolución y calza con una línea de su factura; nunca más de lo
      -- comprado (tope). Ajuste de precio, anula, informativa o por decidir: ningún movimiento (el viejo queda «fuera»)
      if r.tipo = 'nota_credito' then
        v_tope := (v_dev ->> (r.cid::text || ':' || r.numero_linea))::numeric;
        if v_tope is null then
          continue;
        end if;
        if v_tope < r.cantidad then
          v_cant := v_tope * r.factor;
          v_key := v_key || ':t' || v_tope::text;
        end if;
      end if;
      -- 211 (hallazgo 265): un costo que redondea a 0 rompía el check de inv_movimientos y abortaba el local entero. Se
      -- salta (no cuenta: su llave no entra a v_keys, así que un movimiento viejo de esa línea queda «fuera») y la lista
      -- inv_cola.costo_cero la muestra para corregir el factor
      if v_cost <= 0 then
        v_cero := v_cero + 1;
        continue;
      end if;
      v_keys := v_keys || v_key;
      if exists (select 1 from public.inv_movimientos m where m.idem_key = v_key) then
        -- ya estaba: si había quedado afuera porque el comprobante salió y volvió, vuelve a contar
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'volvio', estado_por = v_uid, estado_en = now()
         where m.idem_key = v_key and m.estado = 'reemplazado' and (m.motivo_estado = 'fuera' or m.motivo_estado like 'anulada_nc:%')   -- 212
           and not exists (select 1 from public.inv_movimientos o where o.origen_linea = m.origen_linea and o.estado <> 'reemplazado');
        get diagnostics v_n = row_count;
        v_rev := v_rev + v_n;
        continue;
      end if;
      -- la línea tenía otro movimiento (otra regla): queda reemplazado antes de insertar el nuevo
      update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'regla_nueva', estado_por = v_uid, estado_en = now()
       where m.origen_linea = 'fe:' || r.clave || ':' || r.numero_linea and m.estado <> 'reemplazado';
      get diagnostics v_n = row_count;
      v_rem := v_rem + v_n;
      v_crc := round(v_cost * r.tipo_cambio, 6);
      -- 218: la referencia ignora las compras que esta misma corrida va a dejar «reemplazado» (regla cambiada, factura
      -- anulada por sus notas, comprobante fuera del P&L): antes comparaba contra el costo viejo (2-dic: 42 frenadas)
      v_ult := public._inv_costo_referencia(r.producto_id, v_anul);
      v_est := case when v_ult is not null and (v_crc > v_ult * 3 or v_crc * 3 < v_ult) then 'a_confirmar' else 'vigente' end;
      insert into public.inv_movimientos (location_id, tipo, producto_id, cantidad, costo_unitario, impuesto_unitario, moneda,
                                          tipo_cambio, fecha, recibido_en, proveedor, proveedor_nombre, origen, origen_linea,
                                          idem_key, fe_comprobante_id, fe_numero_linea, regla_id, factor_usado,
                                          cantidad_original, unidad_original, estado, motivo_estado, creado_por)
      values (v_loc, case when r.tipo = 'nota_credito' then 'nc' else 'compra' end, r.producto_id,
              case when r.tipo = 'nota_credito' then -v_cant else v_cant end, v_cost, round(r.imp / v_cant, 6), r.moneda,
              r.tipo_cambio, r.fecha, null::timestamptz, r.emisor_cedula, r.emisor_nombre, 'fe', 'fe:' || r.clave || ':' || r.numero_linea,
              v_key, r.cid, r.numero_linea, r.regla_id, r.factor, r.cantidad,
              public._inv_unidad(r.unidad, r.unidad_comercial), v_est,
              case when v_est = 'a_confirmar' then 'factor: el costo se aleja más de 3 veces del último' end, v_uid);
      v_ins := v_ins + 1;
      if v_est = 'a_confirmar' then v_conf := v_conf + 1; end if;
    end loop;
    -- lo de FE que ya no corresponde (regla cambiada a cuenta o desactivada, comprobante reclasificado o rechazado)
    update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fuera', estado_por = v_uid, estado_en = now()
     -- 210: anti-join con hash en vez de recorrer el arreglo por cada fila (v_keys no tiene nulos e idem_key es not null:
     -- mismo resultado que «not (m.idem_key = any (v_keys))»)
     where m.location_id = v_loc and m.origen = 'fe' and m.estado <> 'reemplazado'
       and not exists (select 1 from unnest(v_keys) k(x) where k.x = m.idem_key);
    get diagnostics v_n = row_count;
    v_rem := v_rem + v_n;
    -- foto ↔ FE: solo si hay movimientos de foto en este local
    if exists (select 1 from public.inv_movimientos m where m.location_id = v_loc and m.origen = 'foto') then
      v_conc := public.fe_conciliacion(v_loc, 400);
      with historicas as (
        -- 211: recepciones cuya FE es histórica (anterior al corte): el costo sale de esa FE, no de la foto
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) c
         where c ->> 'estado' = 'fe_historica'
      ), cruzadas as (
        select (c ->> 'document_id')::uuid as doc, (c ->> 'indice')::int as idx
          from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
         -- 226 (318, D-G21-3): «exacta por confirmar» cuenta como cruzada: la foto con líneas se reemplaza YA y cuenta la
         -- FE (un solo movimiento vigente, I3); si después se elige otra recepción, la foto vuelve (fe_descruzada, abajo)
         where c ->> 'document_id' is not null and c ->> 'estado' in ('conciliada', 'montos_distintos', 'exacta_por_confirmar')
           and c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra') and c ->> 'clase' in ('normal', 'otro_local')
      ), fotos as (
        select m.id, m.estado, m.motivo_estado, f.document_id, f.indice,
               exists (select 1 from cruzadas z where z.doc = f.document_id and z.idx = f.indice) as cruzada,
               exists (select 1 from historicas h where h.doc = f.document_id and h.idx = f.indice) as historica   -- 211
          from public.inv_movimientos m join public.inv_foto_lineas f on f.movimiento_id = m.id
         where m.location_id = v_loc and m.origen = 'foto'
      ), a as (
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_llego', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and f.cruzada and m.estado <> 'reemplazado' returning 1
      ), a2 as (
        -- 211: foto con FE histórica → «reemplazado» (fe_historica): una sola compra
        update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'fe_historica', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and f.historica and m.estado <> 'reemplazado' returning 1
      ), b as (
        update public.inv_movimientos m set estado = 'vigente', motivo_estado = 'fe_descruzada', estado_por = v_uid, estado_en = now()
          from fotos f where f.id = m.id and not f.cruzada and not f.historica   -- 211: «and not f.historica»
                         and m.estado = 'reemplazado' and m.motivo_estado in ('fe_llego', 'fe_historica') returning 1   -- 211: + fe_historica
      )
      select (select count(*) from a) + (select count(*) from a2), (select count(*) from b) into v_n, v_n2;
      v_rem := v_rem + v_n;
      v_rev := v_rev + v_n2;
    end if;
  end loop;
  return jsonb_build_object('resultado', 'ok', 'insertados', v_ins, 'reemplazados', v_rem, 'a_confirmar', v_conf, 'revividos', v_rev,
                            'costo_cero', v_cero, 'anuladas', v_anu);   -- 211 · 212
end;
$function$;
revoke all on function public.inv_compras_sincronizar(text) from public, anon, authenticated;
grant execute on function public.inv_compras_sincronizar(text) to authenticated;
comment on function public.inv_compras_sincronizar(text) is
  'Mig 226 (sobre la 218). Compras de FE al ledger de inventario; la foto con líneas queda reemplazada cuando su FE está conciliada, con montos distintos o «exacta por confirmar» (318).';
