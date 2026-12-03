-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 217 · Compras: gasto por proveedor (SPEC-bandeja-compras-ia, pieza 4, §3.4 y D5)     ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Spec: docs/specs/SPEC-bandeja-compras-ia.md §3.4, §5.1, §5.3, §6 fila 4, §7 y D5 (firma de diseño del dueño, 2-dic).
-- Un bien que NO es inventario (ferretería, repuestos, limpieza) va a una cuenta del P&L por proveedor, sin crear artículo
-- ni movimiento. Gemela de «proveedor de servicios» (211), pero para bienes.
--
-- Agrega:
--   1. `fe_emisor_gasto`: UNA decisión vigente por emisor (cédula) y local, de owner o contador (manager 42501; la ve):
--      la cuenta (de gasto: no `costo_ventas`). Registro, no edición. Precedencia de cada línea, en UN solo lugar (sin
--      doble conteo): regla a producto (208) → regla a cuenta (`fe_linea_cuenta`) → servicio del emisor confirmado (211,
--      solo líneas de servicio fuera de la división 63) → **gasto del emisor (217, cualquier línea fuera de la división
--      63)** → sin cuenta. La división 63 (comidas y alojamiento) sigue una por una, como decidió la 211 (D5 de la 211).
--   2. `fe_emisor_gasto_confirmar` / `fe_emisor_gasto_deshacer` (con nota): no tocan reglas, artículos ni movimientos;
--      deshacer devuelve inv_cola y fe_gastos_por_cuenta EXACTOS a como estaban.
--   3. D5 (`fe_emisor_gasto_pasar_anterior`): sin `p_aplicar`, solo DICE qué tocaría (owner y contador); con
--      `p_aplicar = true`, SOLO el owner: las reglas a artículo vigentes del emisor dejan de usarse, sus compras salen del
--      costo («reemplazado», gasto_emisor) y el artículo que queda sin uso pasa a inactivo. `fe_emisor_gasto_pase` guarda
--      el estado previo; `fe_emisor_gasto_pase_deshacer` (o deshacer la decisión) lo devuelve exacto. ESTA MIGRACIÓN NO
--      APLICA NINGÚN PASE: aplicarlo a datos reales es una firma aparte del dueño.
-- Reemplaza (R13: guarda de md5 sobre el cuerpo VIVO, leído en PROD en solo lectura el 2-dic con ledger 215, igual al
-- del repo y al de una base local armada hasta la 215):
--   · `inv_cola` (214): no ofrece las líneas de un emisor de gasto (ni en `grupos` ni en `historico`); lista nueva
--     `gastos_emisor` (decisiones vigentes + reglas que D5 tocaría + pase activo).
--   · `fe_gastos_por_cuenta` (212): origen nuevo `gasto_emisor`; una NC de un emisor de gasto ya tiene cuenta (no hereda).
-- El resto de cada cuerpo queda letra por letra (lo cuida src/shared/api/feGasto.contrato217.test.ts). No toca
-- `fe_conciliacion` (la reemplaza la pieza 3, mig 216, en paralelo), `inv_compras_sincronizar`, `inv_linea_resolver`,
-- Caja, pagos, sagrados, `pl_cuentas` ni la Edge. Ningún dato existente cambia al aplicarla.
-- Vuelta atrás: scripts/sql/217_rollback.sql. Pruebas y medición: scripts/sql/217_pruebas.py. PASE:
-- docs/pases/PASE-217-gasto-por-proveedor.md.

-- ── 0. Guarda (R13): cuerpos vivos de la 214 / 212, lo nuevo no existe ──────────────────────────────────────
do $guarda217$
declare
  o text;
  h text;
begin
  if to_regprocedure('public._fe211_puede_local(text)') is null or to_regprocedure('public.fe_clase_linea(text,text)') is null
     or to_regprocedure('public.fe_corte_historico()') is null or to_regclass('public.fe_emisor_servicio') is null then
    raise exception '217: falta la 209 o la 211: se para sin tocar nada';
  end if;
  if to_regprocedure('public.fe_emisor_gasto_confirmar(text,text,text,text)') is not null
     or to_regprocedure('public.fe_emisor_gasto_deshacer(uuid,text)') is not null
     or to_regprocedure('public.fe_emisor_gasto_pasar_anterior(uuid,boolean)') is not null
     or to_regprocedure('public.fe_emisor_gasto_pase_deshacer(uuid,text)') is not null
     or to_regprocedure('public._fe_emisor_gasto_pase_revertir(uuid,text)') is not null
     or to_regprocedure('public._fe_emisor_gasto_alcance(text,text)') is not null then
    raise exception '217: las funciones de la 217 ya existen: se para sin tocar nada';
  end if;
  -- las TABLAS pueden existir (la vuelta atrás las conserva: decisiones de personas) y se reusan; con otra forma, no
  if to_regclass('public.fe_emisor_gasto') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'fe_emisor_gasto'
           and column_name in ('id', 'location_id', 'cedula', 'cuenta_pl', 'nota', 'por', 'rol', 'en', 'vigente',
                               'reemplazada_por', 'reemplazada_en', 'nota_baja')) <> 12 then
    raise exception '217: public.fe_emisor_gasto existe con otra forma: se para sin tocar nada';
  end if;
  if to_regclass('public.fe_emisor_gasto_pase') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'fe_emisor_gasto_pase'
           and column_name in ('id', 'location_id', 'cedula', 'decision_id', 'reglas', 'productos', 'movimientos', 'por', 'rol',
                               'en', 'vigente', 'deshecho_por', 'deshecho_en', 'nota_baja', 'resto')) <> 15 then
    raise exception '217: public.fe_emisor_gasto_pase existe con otra forma: se para sin tocar nada';
  end if;
  for o, h in select x.f, x.h from (values
      ('inv_cola',             'ec799d226f1417c1a105f4235227fb07'),    -- 214
      ('fe_gastos_por_cuenta', 'c12b7b2760ec28b8377233f46e60a0e2')) x(f, h) loop   -- 212
    if (select md5(regexp_replace(p.prosrc, '\s', '', 'g'))
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = o) is distinct from h then
      raise exception '217: public.% no es la de la 214/212 (md5 distinto): se para sin tocar nada', o;
    end if;
  end loop;
end
$guarda217$;

-- ── 0b. Decisión «todo lo de este proveedor es gasto de…» (§3.4): una por emisor (cédula) y local ──────────────────
create table if not exists public.fe_emisor_gasto (   -- «if not exists»: la vuelta atrás la conserva (decisiones de personas)
  id              uuid        primary key default gen_random_uuid(),
  location_id     text        not null references public.locations (id),
  cedula          text        not null check (cedula ~ '^[0-9A-Za-z]{9,20}$'),   -- mismo formato que fe_emisor_servicio (211)
  cuenta_pl       text        not null references public.pl_cuentas (id),
  nota            text        check (nota is null or length(nota) <= 500),
  por             uuid        not null,
  rol             text        not null,
  en              timestamptz not null default now(),
  vigente         boolean     not null default true,
  reemplazada_por uuid,
  reemplazada_en  timestamptz,
  nota_baja       text        check (nota_baja is null or length(nota_baja) <= 500),
  constraint fe_emisor_gasto_reemplazo_chk check (vigente = (reemplazada_en is null))
);
create unique index if not exists fe_emisor_gasto_vigente_uq on public.fe_emisor_gasto (location_id, cedula) where vigente;
comment on table public.fe_emisor_gasto is
  'Mig 217. «Todo lo de este proveedor es gasto de…» (SPEC-bandeja-compras-ia §3.4) por emisor (cédula) y local, de owner o contador: sus líneas SIN regla propia (ni producto, ni cuenta, ni servicio del emisor confirmado; la división 63 sigue una por una) van a cuenta_pl, sin artículo ni movimiento. Las reglas a artículo que ya existen quedan hasta «pasar también lo anterior» (D5, fe_emisor_gasto_pase). Registro, no edición. La escriben SOLO las funciones fe_emisor_gasto_*.';
alter table public.fe_emisor_gasto enable row level security;
drop policy if exists fe_emisor_gasto_leer on public.fe_emisor_gasto;
create policy fe_emisor_gasto_leer on public.fe_emisor_gasto
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public._fe211_puede_local(location_id)));   -- sin local, nada
revoke all on table public.fe_emisor_gasto from public, anon, authenticated;
grant select on table public.fe_emisor_gasto to authenticated;

-- D5: «pasar también lo anterior». Qué tocó cada pase, con el estado previo, para deshacerlo exacto.
--   reglas: ids de inv_linea_producto que dejó de usar · productos: [{id, actualizado_en}] que dejó inactivos ·
--   movimientos: [{id, estado, motivo_estado, estado_por, estado_en}] que sacó del costo («reemplazado», gasto_emisor)
create table if not exists public.fe_emisor_gasto_pase (
  id           uuid        primary key default gen_random_uuid(),
  location_id  text        not null references public.locations (id),
  cedula       text        not null,
  decision_id  uuid        not null references public.fe_emisor_gasto (id),
  reglas       uuid[]      not null,
  productos    jsonb       not null default '[]'::jsonb,
  movimientos  jsonb       not null default '[]'::jsonb,
  por          uuid        not null,
  rol          text        not null,
  en           timestamptz not null default now(),
  vigente      boolean     not null default true,
  deshecho_por uuid,
  deshecho_en  timestamptz,
  nota_baja    text        check (nota_baja is null or length(nota_baja) <= 500),
  resto        jsonb,      -- al deshacer: lo que ya había cambiado después y quedó como estaba
  constraint fe_emisor_gasto_pase_deshecho_chk check (vigente = (deshecho_en is null))
);
create unique index if not exists fe_emisor_gasto_pase_vigente_uq on public.fe_emisor_gasto_pase (location_id, cedula) where vigente;
comment on table public.fe_emisor_gasto_pase is
  'Mig 217. D5 de SPEC-bandeja-compras-ia: «pasar también lo anterior» de un emisor de gasto (sus reglas a artículo dejan de usarse, los artículos que quedan sin uso pasan a inactivos y sus compras salen del costo). Guarda el estado previo para deshacer exacto. La escriben SOLO fe_emisor_gasto_pasar_anterior y _fe_emisor_gasto_pase_revertir.';
alter table public.fe_emisor_gasto_pase enable row level security;
drop policy if exists fe_emisor_gasto_pase_leer on public.fe_emisor_gasto_pase;
create policy fe_emisor_gasto_pase_leer on public.fe_emisor_gasto_pase
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador'));
revoke all on table public.fe_emisor_gasto_pase from public, anon, authenticated;
grant select on table public.fe_emisor_gasto_pase to authenticated;

-- ── 1. Alcance de un emisor de gasto en un local (lectura interna) ─────────────────────────────────────────────
-- Las líneas que la decisión manda a la cuenta (mismo criterio que inv_cola y fe_gastos_por_cuenta) y lo que D5 tocaría.
create function public._fe_emisor_gasto_alcance(p_local text, p_cedula text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  with lin as materialized (
    select c.id, l.numero_linea,
           coalesce(c.fecha_emision, x.recibido_en) >= public.fe_corte_historico() as desde_corte,
           public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
           public.fe_clase_linea(l.cabys, l.unidad) as clase,
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63
      from public.fe_comprobantes_pl c
      join public.fe_comprobantes x on x.id = c.id
      join public.fe_lineas l on l.comprobante_id = c.id
     where c.location_id = p_local and c.emisor_cedula = p_cedula
       and c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito')
  ), van as (
    select lin.* from lin
     where not lin.div63
       and not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = p_local and r.proveedor = p_cedula and r.llave = lin.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = p_local and r.proveedor = p_cedula and r.llave = lin.llave)
       and not (lin.clase is not null and exists (select 1 from public.fe_emisor_servicio e
                                                   where e.vigente and e.es_servicio and e.location_id = p_local and e.cedula = p_cedula))
  )
  select jsonb_build_object(
    'lineas', (select count(*) from van),
    'lineas_desde_corte', (select count(*) from van where van.desde_corte),
    'grupos_desde_corte', (select count(distinct van.llave) from van where van.desde_corte),
    'facturas', (select count(distinct van.id) from van),
    'reglas_producto', (select count(*) from public.inv_linea_producto r where r.vigente and r.location_id = p_local and r.proveedor = p_cedula),
    'lineas_div63', (select count(*) from lin where lin.div63));
$function$;
revoke all on function public._fe_emisor_gasto_alcance(text, text) from public, anon, authenticated;

-- ── 2. Confirmar / cambiar la cuenta (owner y contador; manager 42501, §5.1) ───────────────────────────────────
-- → { resultado: 'confirmado' | 'ya_estaba', id, alcance{…} }. No crea reglas, artículos ni movimientos.
create function public.fe_emisor_gasto_confirmar(p_local text, p_cedula text, p_cuenta text, p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_ced  text := btrim(coalesce(p_cedula, ''));
  v_cta  text := nullif(btrim(coalesce(p_cuenta, '')), '');
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_prev public.fe_emisor_gasto%rowtype;
  v_id   uuid;
  v_ya   boolean := false;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo confirma el dueño o el contador' using errcode = '42501';
  end if;
  if p_local is null or not exists (select 1 from public.locations l where l.id = p_local) then
    raise exception 'Local inválido' using errcode = '22023';
  end if;
  if v_ced !~ '^[0-9A-Za-z]{9,20}$' then
    raise exception 'Cédula del emisor inválida' using errcode = '22023';
  end if;
  -- una cuenta de GASTO activa: lo que es costo de ventas (comida, bebida) se inventaría, no va a gasto por proveedor
  if v_cta is null or not exists (select 1 from public.pl_cuentas c where c.id = v_cta and c.activo and c.tipo <> 'costo_ventas') then
    raise exception 'Elegí una cuenta de gasto de la lista' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  -- el emisor tiene que tener FE en ese local (local EFECTIVO: el destino si se reclasificó; como la 211)
  if not exists (select 1 from public.fe_comprobantes c
                   left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
                  where c.emisor_cedula = v_ced
                    and coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) = p_local) then
    raise exception 'Ese emisor no tiene facturas en este local' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-emisor-gasto:' || p_local || '|' || v_ced, 217));
  select * into v_prev from public.fe_emisor_gasto e where e.vigente and e.location_id = p_local and e.cedula = v_ced;
  if found and v_prev.cuenta_pl = v_cta then
    v_id := v_prev.id;
    v_ya := true;
  else
    update public.fe_emisor_gasto e set vigente = false, reemplazada_por = v_uid, reemplazada_en = now()
     where e.vigente and e.location_id = p_local and e.cedula = v_ced;
    insert into public.fe_emisor_gasto (location_id, cedula, cuenta_pl, nota, por, rol)
    values (p_local, v_ced, v_cta, v_nota, v_uid, v_rol)
    returning id into v_id;
    -- un pase de lo anterior (D5) sigue con la decisión nueva: las líneas van a la cuenta nueva
    update public.fe_emisor_gasto_pase g set decision_id = v_id where g.vigente and g.location_id = p_local and g.cedula = v_ced;
  end if;
  return jsonb_build_object('resultado', case when v_ya then 'ya_estaba' else 'confirmado' end, 'id', v_id,
                            'alcance', public._fe_emisor_gasto_alcance(p_local, v_ced));
end;
$function$;
revoke all on function public.fe_emisor_gasto_confirmar(text, text, text, text) from public, anon, authenticated;
grant execute on function public.fe_emisor_gasto_confirmar(text, text, text, text) to authenticated;

-- ── 3. Deshacer un pase de lo anterior (interna): vuelve EXACTO lo que el pase cambió y sigue igual desde entonces ──
-- Regla: vuelve si sigue dada de baja POR ESTE PASE (mismo reemplazado_en) y su llave no tiene otra regla vigente.
-- Movimiento: vuelve a su estado previo si sigue «reemplazado · gasto_emisor», su regla volvió y su línea no tiene otro
-- movimiento que cuente. Artículo: vuelve a activo si sigue inactivo desde el pase. Lo demás queda y se dice (resto).
create function public._fe_emisor_gasto_pase_revertir(p_pase uuid, p_nota text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  g       public.fe_emisor_gasto_pase%rowtype;
  v_r     uuid;
  v_ok    uuid[] := '{}';
  v_resto jsonb := '[]'::jsonb;
  m       jsonb;
  p       jsonb;
  v_n     int;
  v_nr    int := 0;
  v_nm    int := 0;
  v_np    int := 0;
begin
  select * into g from public.fe_emisor_gasto_pase x where x.id = p_pase for update;
  if not found or not g.vigente then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', p_pase);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || g.location_id, 208));
  foreach v_r in array g.reglas loop
    update public.inv_linea_producto r set vigente = true, reemplazado_por = null, reemplazado_en = null
     where r.id = v_r and not r.vigente and r.reemplazado_en = g.en
       and not exists (select 1 from public.inv_linea_producto o where o.vigente and o.location_id = r.location_id
                         and o.proveedor = r.proveedor and o.llave = r.llave)
       and not exists (select 1 from public.fe_linea_cuenta o where o.vigente and o.location_id = r.location_id
                         and o.proveedor = r.proveedor and o.llave = r.llave);
    get diagnostics v_n = row_count;
    if v_n = 1 then
      v_ok := v_ok || v_r;
      v_nr := v_nr + 1;
    else
      v_resto := v_resto || jsonb_build_object('regla', v_r);
    end if;
  end loop;
  for m in select * from jsonb_array_elements(g.movimientos) loop
    update public.inv_movimientos x
       set estado = m ->> 'estado', motivo_estado = m ->> 'motivo_estado',
           estado_por = (m ->> 'estado_por')::uuid, estado_en = (m ->> 'estado_en')::timestamptz
     where x.id = (m ->> 'id')::uuid and x.estado = 'reemplazado' and x.motivo_estado = 'gasto_emisor'
       and x.regla_id = any (v_ok)
       and not exists (select 1 from public.inv_movimientos o where o.origen_linea = x.origen_linea and o.estado <> 'reemplazado');
    get diagnostics v_n = row_count;
    if v_n = 1 then v_nm := v_nm + 1; else v_resto := v_resto || jsonb_build_object('movimiento', m ->> 'id'); end if;
  end loop;
  for p in select * from jsonb_array_elements(g.productos) loop
    update public.inv_productos x set activo = true, actualizado_en = (p ->> 'actualizado_en')::timestamptz
     where x.id = (p ->> 'id')::uuid and not x.activo and x.actualizado_en = g.en;
    get diagnostics v_n = row_count;
    if v_n = 1 then v_np := v_np + 1; else v_resto := v_resto || jsonb_build_object('producto', p ->> 'id'); end if;
  end loop;
  update public.fe_emisor_gasto_pase x set vigente = false, deshecho_por = v_uid, deshecho_en = now(), nota_baja = p_nota,
         resto = v_resto
   where x.id = p_pase;
  return jsonb_build_object('resultado', 'deshecho', 'id', p_pase, 'reglas', v_nr, 'movimientos', v_nm, 'productos', v_np,
                            'quedaron', v_resto);
end;
$function$;
revoke all on function public._fe_emisor_gasto_pase_revertir(uuid, text) from public, anon, authenticated;

-- ── 4. Deshacer la decisión (owner y contador; con nota): si hubo pase de lo anterior, se deshace primero ─────────
create function public.fe_emisor_gasto_deshacer(p_id uuid, p_nota text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_row  public.fe_emisor_gasto%rowtype;
  v_pase uuid;
  v_pr   jsonb;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo deshace el dueño o el contador' using errcode = '42501';
  end if;
  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then
    raise exception 'Escribí por qué se deshace (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select * into v_row from public.fe_emisor_gasto e where e.id = p_id;
  if not found then
    raise exception 'Esa decisión no existe' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-emisor-gasto:' || v_row.location_id || '|' || v_row.cedula, 217));
  update public.fe_emisor_gasto e set vigente = false, reemplazada_por = v_uid, reemplazada_en = now(), nota_baja = v_nota
   where e.id = p_id and e.vigente;
  if not found then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', p_id);
  end if;
  select g.id into v_pase from public.fe_emisor_gasto_pase g where g.vigente and g.location_id = v_row.location_id and g.cedula = v_row.cedula;
  if v_pase is not null then
    v_pr := public._fe_emisor_gasto_pase_revertir(v_pase, v_nota);
  end if;
  return jsonb_build_object('resultado', 'deshecho', 'id', p_id, 'pase', v_pr);
end;
$function$;
revoke all on function public.fe_emisor_gasto_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_emisor_gasto_deshacer(uuid, text) to authenticated;

-- ── 5. D5: «pasar también lo anterior» ─────────────────────────────────────────────────────────────────────────
-- p_aplicar false (por defecto): SOLO dice qué tocaría (owner y contador). p_aplicar true: lo hace (SOLO owner; firma:
-- cambia qué cuenta como costo de inventario). Las reglas a artículo vigentes del emisor en el local dejan de usarse
-- (sus líneas pasan a la cuenta de la decisión), sus compras que contaban salen del costo («reemplazado»,
-- motivo gasto_emisor) y el artículo que queda sin regla vigente ni compra que cuente pasa a inactivo (no se borra).
-- Las reglas de líneas de la división 63 (comidas y alojamiento) NO se tocan: quedarían «sin cuenta» (el gasto del emisor no
-- las cubre, como en la 211); la vista las cuenta como «quedan como están». La vista dice además qué meses y qué cuentas
-- del P&L cambian (conteos, sin montos). Se deshace con fe_emisor_gasto_pase_deshacer o al deshacer la decisión.
create function public.fe_emisor_gasto_pasar_anterior(p_id uuid, p_aplicar boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid   uuid := auth.uid();
  v_rol   text := public._fe_rol_compras();
  d       public.fe_emisor_gasto%rowtype;
  v_reg   uuid[];
  v_prods uuid[];
  v_movs  jsonb;
  v_pinfo jsonb;
  v_crc   numeric;
  v_pase  uuid;
  v_d63   uuid[];   -- reglas de la división 63: quedan como están
  v_camb  jsonb;    -- qué cuentas y meses cambian
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo ve el dueño o el contador' using errcode = '42501';
  end if;
  if p_aplicar is null then
    raise exception 'Falta decir si se aplica' using errcode = '22023';
  end if;
  if p_aplicar and v_rol <> 'owner' then
    raise exception 'Pasar lo anterior a gasto lo aplica solo el dueño' using errcode = '42501';
  end if;
  select * into d from public.fe_emisor_gasto e where e.id = p_id and e.vigente;
  if not found then
    raise exception 'Esa decisión no está vigente' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-emisor-gasto:' || d.location_id || '|' || d.cedula, 217));
  perform pg_advisory_xact_lock(hashtextextended('inv-sync:' || d.location_id, 208));
  if exists (select 1 from public.fe_emisor_gasto_pase g where g.vigente and g.location_id = d.location_id and g.cedula = d.cedula) then
    raise exception 'Lo anterior de este proveedor ya se pasó a gasto (deshacelo primero)' using errcode = '22023';
  end if;
  -- llaves del emisor en el local con líneas de la división 63 (una pasada por sus líneas)
  with l63 as (
    select distinct public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     where c.location_id = d.location_id and c.emisor_cedula = d.cedula
       and regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%'
  )
  select coalesce(array_agg(r.id order by r.id) filter (where not (r.llave in (select llave from l63)
                                                                    or regexp_replace(coalesce(r.cabys, ''), '[ \t\r\n]', '', 'g') like '63%')), '{}'),
         coalesce(array_agg(r.id order by r.id) filter (where r.llave in (select llave from l63)
                                                         or regexp_replace(coalesce(r.cabys, ''), '[ \t\r\n]', '', 'g') like '63%'), '{}')
    into v_reg, v_d63
    from public.inv_linea_producto r
   where r.vigente and r.location_id = d.location_id and r.proveedor = d.cedula;
  -- compras que hoy cuentan (o esperan confirmación) por esas reglas
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'estado', m.estado, 'motivo_estado', m.motivo_estado,
                                               'estado_por', m.estado_por, 'estado_en', m.estado_en) order by m.id), '[]'::jsonb),
         coalesce(sum(m.costo_crc * m.cantidad) filter (where m.estado = 'vigente'), 0)
    into v_movs, v_crc
    from public.inv_movimientos m
   where m.origen = 'fe' and m.regla_id = any (v_reg) and m.estado <> 'reemplazado';
  -- artículos que quedan sin uso: activos, sin otra regla vigente (de otra llave o proveedor) y sin otra compra que cuente
  v_prods := array(select p.id from public.inv_productos p
                    where p.activo and p.id in (select r.producto_id from public.inv_linea_producto r where r.id = any (v_reg))
                      and not exists (select 1 from public.inv_linea_producto o where o.vigente and o.producto_id = p.id and not (o.id = any (v_reg)))
                      and not exists (select 1 from public.inv_movimientos o where o.producto_id = p.id and o.estado <> 'reemplazado'
                                        and not (o.origen = 'fe' and o.regla_id = any (v_reg)))
                    order by p.id);
  if not p_aplicar then
    -- qué cambia en el P&L: líneas de esas reglas cuya cuenta (la del artículo) no es la de la decisión, por par de cuentas,
    -- y en cuántos meses (de emisión, hora CR). Solo conteos
    with lin as (
      select p.cuenta_pl as de, to_char(c.fecha_emision at time zone 'America/Costa_Rica', 'YYYY-MM') as mes
        from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
        join public.inv_linea_producto r on r.id = any (v_reg) and r.location_id = c.location_id and r.proveedor = c.emisor_cedula
             and r.llave = public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial))
        join public.inv_productos p on p.id = r.producto_id
       where c.location_id = d.location_id and c.emisor_cedula = d.cedula
    )
    select jsonb_build_object(
             'cuentas', coalesce((select jsonb_agg(jsonb_build_object('de', z.de, 'a', d.cuenta_pl, 'lineas', z.n) order by z.de)
                                    from (select lin.de, count(*) as n from lin where lin.de is distinct from d.cuenta_pl group by lin.de) z), '[]'::jsonb),
             'lineas_misma_cuenta', (select count(*) from lin where lin.de = d.cuenta_pl),
             'meses', (select count(distinct lin.mes) from lin where lin.de is distinct from d.cuenta_pl and lin.mes is not null),
             'meses_lista', coalesce((select jsonb_agg(distinct lin.mes order by lin.mes) from lin
                                       where lin.de is distinct from d.cuenta_pl and lin.mes is not null), '[]'::jsonb))
      into v_camb;
    return v_camb || jsonb_build_object('resultado', 'vista', 'id', p_id, 'reglas', cardinality(v_reg),
                              'reglas_div63_quedan', cardinality(v_d63),
                              'movimientos', jsonb_array_length(v_movs), 'costo_crc', round(v_crc, 2),
                              'productos', cardinality(v_prods),
                              'productos_nombres', coalesce((select jsonb_agg(p.nombre order by lower(p.nombre))
                                                               from public.inv_productos p where p.id = any (v_prods)), '[]'::jsonb));
  end if;
  if cardinality(v_reg) = 0 then
    return jsonb_build_object('resultado', 'nada', 'id', p_id);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'actualizado_en', p.actualizado_en) order by p.id), '[]'::jsonb)
    into v_pinfo from public.inv_productos p where p.id = any (v_prods);
  update public.inv_movimientos m set estado = 'reemplazado', motivo_estado = 'gasto_emisor', estado_por = v_uid, estado_en = now()
   where m.id in (select (x ->> 'id')::uuid from jsonb_array_elements(v_movs) x);
  update public.inv_linea_producto r set vigente = false, reemplazado_por = v_uid, reemplazado_en = now()
   where r.id = any (v_reg);
  update public.inv_productos p set activo = false, actualizado_en = now() where p.id = any (v_prods);
  insert into public.fe_emisor_gasto_pase (location_id, cedula, decision_id, reglas, productos, movimientos, por, rol)
  values (d.location_id, d.cedula, d.id, v_reg, v_pinfo, v_movs, v_uid, v_rol)
  returning id into v_pase;
  return jsonb_build_object('resultado', 'pasado', 'id', p_id, 'pase', v_pase, 'reglas', cardinality(v_reg),
                            'movimientos', jsonb_array_length(v_movs), 'costo_crc', round(v_crc, 2), 'productos', cardinality(v_prods));
end;
$function$;
revoke all on function public.fe_emisor_gasto_pasar_anterior(uuid, boolean) from public, anon, authenticated;
grant execute on function public.fe_emisor_gasto_pasar_anterior(uuid, boolean) to authenticated;

-- ── 6. Deshacer el pase de lo anterior (owner y contador; con nota): la decisión de gasto sigue ─────────────────
create function public.fe_emisor_gasto_pase_deshacer(p_pase uuid, p_nota text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  g      public.fe_emisor_gasto_pase%rowtype;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo deshace el dueño o el contador' using errcode = '42501';
  end if;
  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then
    raise exception 'Escribí por qué se deshace (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select * into g from public.fe_emisor_gasto_pase x where x.id = p_pase;
  if not found then
    raise exception 'Ese pase no existe' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-emisor-gasto:' || g.location_id || '|' || g.cedula, 217));
  return public._fe_emisor_gasto_pase_revertir(p_pase, v_nota);
end;
$function$;
revoke all on function public.fe_emisor_gasto_pase_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_emisor_gasto_pase_deshacer(uuid, text) to authenticated;

-- ── 7. inv_cola: cuerpo de la 214 + los cambios marcados «217» ───────────────────────────────────────────
create or replace function public.inv_cola(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_hoy  date := (now() at time zone 'America/Costa_Rica')::date;
  v_conc jsonb;
  v_res  jsonb;
  v_corte timestamptz := public.fe_corte_historico();   -- 209
begin
  if v_rol is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 400);
  with locs as (
    select l.id from public.locations l where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id)
  ), lin as (
    select c.location_id as loc, c.emisor_cedula as prov, c.clave, c.tipo, c.moneda, c.tipo_cambio, c.id as cid,   -- 212: cid
           (c.fecha_emision at time zone 'America/Costa_Rica')::date as fecha,
           x.emisor_nombre, l.numero_linea, l.codigo_comercial, l.cabys, l.detalle, l.cantidad,
           public._inv_unidad(l.unidad, l.unidad_comercial) as uni,
           public.fe_clase_linea(l.cabys, l.unidad) as clase, l.unidad as unidad_fe,                                 -- 211: con la unidad cruda
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63,       -- 211: D5, una por una
           coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0)) as sub,
           -- 214: desde el corte (firma del dueño, 30-nov) = pendiente; antes = histórico. Sin fecha legible, la de llegada
           coalesce(c.fecha_emision, x.recibido_en) >= v_corte as desde_corte
      from public.fe_comprobantes_pl c
      join locs on locs.id = c.location_id
      join public.fe_comprobantes x on x.id = c.id
      join public.fe_lineas l on l.comprobante_id = c.id
     where c.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito', 'nota_debito') and c.emisor_cedula is not null
  ), lk as (
    select lin.*, public._inv_llave(lin.codigo_comercial, lin.cabys, lin.detalle, lin.uni) as llave from lin
  ), nsx as (
    -- 212: notas de crédito unidas que nunca mueven stock (ajuste de precio, anula —sale la compra—, informativa)
    select distinct x.nota_id from public._fe_notas(null, null) x
     where x.nota_tipo = 'nota_credito' and x.vinculo in ('unida', 'historica') and x.efecto in ('ajuste_precio', 'anula', 'sin_efecto')
  ), es as (
    -- 211: emisores confirmados como proveedor de servicios en el local: sus líneas de servicio toman la cuenta del emisor
    select e.location_id, e.cedula from public.fe_emisor_servicio e where e.vigente and e.es_servicio
  ), eg as (
    -- 217 (§3.4): emisores de gasto en el local: sus líneas sin regla propia van a la cuenta de la decisión
    select g.id, g.location_id, g.cedula, g.cuenta_pl, g.en, g.rol from public.fe_emisor_gasto g
     where g.vigente and g.location_id in (select id from locs)
  ), sin as (
    select lk.* from lk
     where not exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       and not exists (select 1 from public.fe_linea_cuenta r where r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave)
       -- 211: la línea de servicio de un emisor confirmado ya tiene cuenta (la del emisor); la división 63 sigue una por una
       and not (lk.clase is not null and not lk.div63
                and exists (select 1 from es where es.location_id = lk.loc and es.cedula = lk.prov))
       -- 212: la línea de una NC que no mueve stock no se ofrece como «producto nuevo»
       and not (lk.tipo = 'nota_credito' and exists (select 1 from nsx where nsx.nota_id = lk.cid))
       -- 217 (§3.4): la línea de un emisor de gasto ya tiene cuenta (la de la decisión); la división 63 sigue una por una
       and not (not lk.div63 and exists (select 1 from eg where eg.location_id = lk.loc and eg.cedula = lk.prov))
  ), grupos as (
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)   -- 211
                      order by (s.tipo = 'nota_credito'), s.fecha desc, s.clave desc, s.numero_linea))[1] as ej
      from sin s
     where s.desde_corte   -- 214: solo las líneas desde el corte son pendientes
     group by s.loc, s.prov, s.llave
  ), hist as (
    -- 214 (D6): líneas anteriores al corte sin asociar, aparte (plegadas en la pantalla). Solo facturas, tiquetes y
    -- facturas de compra: sirven para la serie de precios; una NC no entra al promedio (decisión de la 208)
    select s.loc, s.prov, s.llave, count(*) as n, max(s.fecha) as ultima_fecha,
           (array_agg(jsonb_build_object('emisor_nombre', s.emisor_nombre, 'codigo', nullif(btrim(coalesce(s.codigo_comercial, '')), ''),
                                         'cabys', s.cabys, 'detalle', s.detalle, 'unidad', s.uni, 'cantidad', s.cantidad,
                                         'moneda', s.moneda, 'costo_linea', case when s.cantidad > 0 and s.sub > 0 then round(s.sub / s.cantidad, 6) end,
                                         'tipo_cambio', s.tipo_cambio, 'fecha', s.fecha,
                                         'clase', s.clase, 'unidad_fe', s.unidad_fe)
                      order by s.fecha desc nulls last, s.clave desc, s.numero_linea))[1] as ej
      from sin s
     where not s.desde_corte and s.tipo in ('factura', 'tiquete', 'factura_compra')
     group by s.loc, s.prov, s.llave
  ), fotos as (
    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r, it.v as item, it.i - 1 as item_i
      from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) r
      join public.documents d on d.id = (r ->> 'document_id')::uuid
      cross join lateral (select case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos' -> (r ->> 'indice')::int
                                      when (r ->> 'indice')::int = 0 then d.raw_json end as el) e
      cross join lateral jsonb_array_elements(case when jsonb_typeof(e.el -> 'items') = 'array' then e.el -> 'items' else '[]'::jsonb end)
           with ordinality it(v, i)
     where r ->> 'estado' in ('recibo_sin_fe', 'falta_fe_vencida') and r ->> 'location_id' is not null
       -- 209: una foto anterior al corte que esperaba una FE («falta FE», con las vencidas) no se ofrece: su FE histórica
       -- nunca se cruza con ella (doble costo). Un «recibo sin FE» (proveedor que no emite FE) sigue entrando (dueño, 30-nov)
       and (r ->> 'estado' = 'recibo_sin_fe' or d.created_at >= v_corte)
       and not exists (select 1 from public.inv_foto_lineas f where f.document_id = (r ->> 'document_id')::uuid
                         and f.indice = (r ->> 'indice')::int and f.item = it.i - 1)
  )
  select jsonb_build_object(
    'hoy', v_hoy, 'rol', v_rol,
    'grupos', coalesce((select jsonb_agg(g.ej || jsonb_build_object(
                 'location_id', g.loc, 'proveedor', g.prov, 'llave', g.llave, 'lineas', g.n, 'ultima_fecha', g.ultima_fecha,
                 'antecedentes', coalesce((select jsonb_agg(jsonb_build_object('unidad', a.unidad, 'factor', a.factor,
                                                   'producto_id', a.producto_id, 'producto', p.nombre, 'producto_unidad', p.unidad)
                                                   order by a.unidad, a.id)
                                             from public.inv_linea_producto a join public.inv_productos p on p.id = a.producto_id
                                            where a.vigente and a.location_id = g.loc and a.proveedor = g.prov
                                              and g.ej ->> 'codigo' is not null and a.codigo_comercial = g.ej ->> 'codigo'
                                              and a.unidad <> g.ej ->> 'unidad'), '[]'::jsonb))
                 order by g.n desc, g.ultima_fecha desc, g.loc, g.prov, g.llave) from grupos g), '[]'::jsonb),
    -- 214 (D6): histórico, sin antecedentes (no se resuelve desde ahí); la más reciente primero
    'historico', coalesce((select jsonb_agg(h.ej || jsonb_build_object(
                 'location_id', h.loc, 'proveedor', h.prov, 'llave', h.llave, 'lineas', h.n, 'ultima_fecha', h.ultima_fecha)
                 order by h.ultima_fecha desc nulls last, h.n desc, h.loc, h.prov, h.llave) from hist h), '[]'::jsonb),
    'fotos', coalesce((select jsonb_agg(jsonb_build_object(
                 'location_id', f.loc, 'document_id', f.doc, 'indice', f.idx, 'item', f.item_i, 'estado', f.r ->> 'estado',
                 'proveedor', f.r ->> 'proveedor', 'fecha', f.r ->> 'fecha', 'moneda', f.r ->> 'moneda',
                 'descripcion', f.item ->> 'descripcion', 'codigo', f.item ->> 'codigo', 'unidad', f.item ->> 'unidad',
                 'cantidad', public.fe_num(f.item ->> 'cantidad'), 'precio_unitario', public.fe_num(f.item ->> 'precio_unitario'),
                 'total', public.fe_num(f.item ->> 'total'))
                 order by f.r ->> 'fecha' desc, f.doc, f.idx, f.item_i) from fotos f), '[]'::jsonb),
    'a_confirmar', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', m.id, 'estado', m.estado, 'location_id', m.location_id, 'producto_id', m.producto_id, 'producto', p.nombre, 'unidad', p.unidad,
                 'fecha', m.fecha, 'proveedor_nombre', m.proveedor_nombre, 'origen', m.origen, 'cantidad', m.cantidad,
                 'cantidad_original', m.cantidad_original, 'unidad_original', m.unidad_original, 'factor', m.factor_usado,
                 'costo_crc', m.costo_crc,
                 'ultimo_crc', (select u.costo_crc from public.inv_movimientos u where u.producto_id = m.producto_id and u.tipo = 'compra'
                                  and u.estado = 'vigente' order by u.fecha desc, u.creado_en desc, u.id desc limit 1),
                 'motivo', m.motivo_estado,
                 -- la llave de la regla (solo FE), para corregir el factor desde la misma tarjeta
                 'regla_proveedor', rg.proveedor, 'regla_codigo', rg.codigo_comercial, 'regla_cabys', rg.cabys,
                 'regla_detalle', rg.detalle_norm, 'regla_unidad', rg.unidad) order by m.fecha desc, m.id)
               from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
               left join public.inv_linea_producto rg on m.origen = 'fe' and rg.id = m.regla_id
              where m.estado in ('a_confirmar', 'sin_documento') and m.location_id in (select id from locs)), '[]'::jsonb),
    'sin_cantidad', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle)
                 order by lk.fecha desc, lk.clave, lk.numero_linea)
               from lk where lk.tipo <> 'nota_debito' and not (lk.cantidad > 0 and lk.sub > 0)
                 and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc
                               and r.proveedor = lk.prov and r.llave = lk.llave)), '[]'::jsonb),
    -- 211 (M2): líneas con regla de una FE sin fecha legible: no entran al costo hasta corregirla
    'sin_fecha', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle)
                 order by lk.clave, lk.numero_linea)
               from lk where lk.fecha is null
                 and exists (select 1 from public.inv_linea_producto r where r.vigente and r.location_id = lk.loc
                               and r.proveedor = lk.prov and r.llave = lk.llave)), '[]'::jsonb),
    -- 211 (hallazgo 265): líneas con regla cuyo costo por unidad del producto redondea a 0 (6 decimales): sincronizar
    -- las salta en vez de abortar el local entero; se corrigen cambiando el factor
    'costo_cero', coalesce((select jsonb_agg(jsonb_build_object('location_id', lk.loc, 'proveedor', lk.prov,
                 'emisor_nombre', lk.emisor_nombre, 'clave_fin', right(lk.clave, 10), 'linea', lk.numero_linea, 'detalle', lk.detalle,
                 'factor', r.factor, 'producto_id', r.producto_id)
                 order by lk.fecha desc nulls last, lk.clave, lk.numero_linea)
               from lk join public.inv_linea_producto r on r.vigente and r.location_id = lk.loc and r.proveedor = lk.prov and r.llave = lk.llave
              where lk.tipo in ('factura', 'tiquete', 'factura_compra', 'nota_credito') and lk.cantidad > 0 and lk.sub > 0
                -- prefiltro exacto: factor ≤ 100000 (check de inv_linea_producto), así que con sub/cantidad ≥ 0,05 el
                -- costo es ≥ 0,0000005 y no redondea a 0; deja pocas líneas para el join con las reglas
                and lk.sub < 0.05 * lk.cantidad
                and round(lk.sub / (lk.cantidad * r.factor), 6) <= 0), '[]'::jsonb),
    -- 211 (D11): reglas vigentes a PRODUCTO sobre líneas que Hacienda clasifica como servicio: nada cambia solo, owner o
    -- contador las pasan a cuenta con «Cambiar» (inv_linea_resolver con la llave de la regla)
    'servicios_producto', coalesce((select jsonb_agg(jsonb_build_object('location_id', r.location_id, 'proveedor', r.proveedor,
                 'emisor_nombre', z.emisor_nombre, 'producto_id', r.producto_id, 'producto', p.nombre, 'clase', z.clase,
                 'lineas', z.n, 'regla_codigo', r.codigo_comercial, 'regla_cabys', r.cabys, 'regla_detalle', r.detalle_norm,
                 'regla_unidad', r.unidad)
                 order by r.location_id, z.emisor_nombre, p.nombre, r.id)
               from (select lk.loc, lk.prov, lk.llave, min(lk.clase) as clase, count(*) as n, max(lk.emisor_nombre) as emisor_nombre
                       from lk where lk.clase is not null group by lk.loc, lk.prov, lk.llave) z
               join public.inv_linea_producto r on r.vigente and r.location_id = z.loc and r.proveedor = z.prov and r.llave = z.llave
               join public.inv_productos p on p.id = r.producto_id), '[]'::jsonb),
    -- 217 (§3.4, D5): decisiones vigentes de gasto por proveedor; reglas_producto = lo que «pasar también lo anterior» tocaría
    'gastos_emisor', coalesce((select jsonb_agg(jsonb_build_object('decision_id', eg.id, 'location_id', eg.location_id,
                 'proveedor', eg.cedula, 'cuenta', eg.cuenta_pl, 'decidido_en', eg.en, 'rol', eg.rol,
                 'emisor_nombre', (select coalesce(x.emisor_nombre, x.emisor_nombre_comercial) from public.fe_comprobantes x
                                    where x.emisor_cedula = eg.cedula order by x.fecha_emision desc nulls last, x.id limit 1),
                 'reglas_producto', (select count(*) from public.inv_linea_producto r
                                      where r.vigente and r.location_id = eg.location_id and r.proveedor = eg.cedula),
                 'pase_id', (select g.id from public.fe_emisor_gasto_pase g
                              where g.vigente and g.location_id = eg.location_id and g.cedula = eg.cedula))
                 order by eg.location_id, eg.cedula) from eg), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'location_id', p.location_id, 'nombre', p.nombre,
                 'unidad', p.unidad, 'area', p.area, 'categoria', p.categoria, 'cuenta_pl', p.cuenta_pl)
                 order by p.location_id, lower(p.nombre), p.id)
               from public.inv_productos p where p.activo and p.location_id in (select id from locs)), '[]'::jsonb),
    'cuentas', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'nombre', c.nombre, 'tipo', c.tipo,
                 'finance_account_id', c.finance_account_id) order by c.orden, c.id)
               from public.pl_cuentas c where c.activo), '[]'::jsonb))
    into v_res;
  return v_res;
end;
$function$;
revoke all on function public.inv_cola(text) from public, anon, authenticated;
grant execute on function public.inv_cola(text) to authenticated;
comment on function public.inv_cola(text) is
  'Mig 217. Cola de compras: grupos = líneas sin asociar desde el corte FE; historico = anteriores al corte (D6); sin las líneas de un emisor de gasto (§3.4); gastos_emisor = decisiones vigentes. Owner, contador y el manager de su local.';

-- ── 8. fe_gastos_por_cuenta: cuerpo de la 212 + los cambios marcados «217» ───────────────────────────────────
create or replace function public.fe_gastos_por_cuenta(p_local text, p_desde date, p_hasta date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_locs text[] := array(select l.id from public.locations l where public._fe211_puede_local(l.id));   -- ronda 4
  v_res  jsonb;
  v_nc_sin boolean;   -- 212 (P2)
begin
  if v_rol is null or (p_local is not null and not public._fe211_puede_local(p_local)) then   -- ronda 4
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta or p_hasta - p_desde > 400 then
    raise exception 'fe_gastos_por_cuenta: período inválido (máximo 400 días)' using errcode = '22023';
  end if;
  -- 212 (P2): ¿alguna línea de NC del período sin cuenta propia (ni producto, ni regla, ni emisor de servicio)? Solo
  -- entonces hace falta _fe_notas (heredar la cuenta de su factura, D6); si no, el resultado es el mismo sin llamarla
  select exists (
    select 1
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     cross join lateral (select public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
                                public.fe_clase_linea(l.cabys, l.unidad) as clase,
                                regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63) k
     where c.tipo = 'nota_credito' and c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)
       and c.fecha_emision is not null
       and (c.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta
       and not exists (select 1 from public.inv_linea_producto rp
                        where rp.vigente and rp.location_id = c.location_id and rp.proveedor = c.emisor_cedula and rp.llave = k.llave)
       and not exists (select 1 from public.fe_linea_cuenta rc
                        where rc.vigente and rc.location_id = c.location_id and rc.proveedor = c.emisor_cedula and rc.llave = k.llave)
       and not (k.clase is not null and not k.div63
                and exists (select 1 from public.fe_emisor_servicio es
                             where es.vigente and es.es_servicio and es.location_id = c.location_id and es.cedula = c.emisor_cedula))
       -- 217 (§3.4): ni emisor de gasto (fuera de la división 63)
       and not (not k.div63
                and exists (select 1 from public.fe_emisor_gasto eg
                             where eg.vigente and eg.location_id = c.location_id and eg.cedula = c.emisor_cedula))
  ) into v_nc_sin;
  with nx as materialized (
    -- 212 (D6): nota de crédito → su factura (una; la primera si se repartió), para heredar la cuenta
    select distinct on (x.nota_id) x.nota_id, x.factura_id from public._fe_notas(null, null) x
     where v_nc_sin   -- 212 (P2): sin NC sin cuenta en el período, no se llama
       and x.nota_tipo = 'nota_credito' and x.vinculo in ('unida', 'historica') and x.factura_id is not null
     order by x.nota_id, x.factura_id
  ), lin as materialized (
    -- la llave y la clase se calculan UNA vez por línea (R39)
    select c.id as cid, c.location_id as loc, c.emisor_cedula as ced, c.tipo,   -- 212: cid
           round(coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0), 0) * c.tipo_cambio
                 * case when c.tipo = 'nota_credito' then -1 else 1 end, 2) as monto,
           public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)) as llave,
           public.fe_clase_linea(l.cabys, l.unidad) as clase,
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%' as div63,
           true as en_periodo   -- 212
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     where c.location_id = any (v_locs) and (p_local is null or c.location_id = p_local)
       and c.fecha_emision is not null
       and (c.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta
    union all
    -- 212 (D6): las líneas de la factura de cada NC del período (de cualquier fecha), solo para repartir su cuenta
    select c.id, c.location_id, c.emisor_cedula, c.tipo,
           round(coalesce(l.subtotal, l.monto_total - coalesce(l.descuento, 0), 0) * c.tipo_cambio, 2),
           public._inv_llave(l.codigo_comercial, l.cabys, l.detalle, public._inv_unidad(l.unidad, l.unidad_comercial)),
           public.fe_clase_linea(l.cabys, l.unidad),
           regexp_replace(coalesce(l.cabys, ''), '[ \t\r\n]', '', 'g') like '63%',
           false
      from public.fe_comprobantes_pl c join public.fe_lineas l on l.comprobante_id = c.id
     where c.id in (select nx.factura_id from nx
                     where nx.nota_id in (select c2.id from public.fe_comprobantes_pl c2
                                           where c2.tipo = 'nota_credito' and c2.location_id = any (v_locs)
                                             and (p_local is null or c2.location_id = p_local) and c2.fecha_emision is not null
                                             and (c2.fecha_emision at time zone 'America/Costa_Rica')::date between p_desde and p_hasta))
  ), res0 as (
    select lin.cid, lin.tipo, lin.en_periodo, lin.monto,
           case when rp.id is not null then 'producto' when rc.id is not null then 'regla'
                when lin.clase is not null and not lin.div63 and es.id is not null then 'emisor'
                when not lin.div63 and eg.id is not null then 'gasto_emisor'   -- 217 (§3.4)
                else 'sin_cuenta' end as origen,
           coalesce(p.cuenta_pl, rc.cuenta_pl, case when lin.clase is not null and not lin.div63 then es.cuenta_pl end,
                    case when not lin.div63 then eg.cuenta_pl end) as cuenta   -- 217
      from lin
      left join public.inv_linea_producto rp on rp.vigente and rp.location_id = lin.loc and rp.proveedor = lin.ced and rp.llave = lin.llave
      left join public.inv_productos p on p.id = rp.producto_id
      left join public.fe_linea_cuenta rc on rp.id is null and rc.vigente and rc.location_id = lin.loc and rc.proveedor = lin.ced and rc.llave = lin.llave
      left join public.fe_emisor_servicio es on es.vigente and es.es_servicio and es.location_id = lin.loc and es.cedula = lin.ced
      left join public.fe_emisor_gasto eg on eg.vigente and eg.location_id = lin.loc and eg.cedula = lin.ced   -- 217 (§3.4)
  ), peso as (
    -- 212 (D6): cómo se reparte cada factura entre sus cuentas (por monto sin IVA de sus líneas con cuenta)
    select r.cid as fid, r.cuenta, sum(r.monto) / nullif(sum(sum(r.monto)) over (partition by r.cid), 0) as peso
      from res0 r
     where not r.en_periodo and r.cuenta is not null and r.monto > 0
     group by r.cid, r.cuenta
  ), res as (
    select res0.monto, res0.origen, res0.cuenta
      from res0
     where res0.en_periodo
       and not (res0.origen = 'sin_cuenta' and res0.tipo = 'nota_credito'
                and exists (select 1 from nx join peso on peso.fid = nx.factura_id where nx.nota_id = res0.cid))
    union all
    -- 212 (D6): línea de NC sin cuenta propia → hereda las cuentas de su factura, en proporción
    select res0.monto * peso.peso, 'heredada', peso.cuenta
      from res0 join nx on nx.nota_id = res0.cid join peso on peso.fid = nx.factura_id
     where res0.en_periodo and res0.origen = 'sin_cuenta' and res0.tipo = 'nota_credito'
  ), agg as (
    select res.cuenta, res.origen, round(sum(res.monto), 2) as monto, count(*) as lineas from res group by res.cuenta, res.origen
  )
  select jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'local', p_local,
           'total_crc', coalesce((select sum(a.monto) from agg a), 0),
           'cuentas', coalesce(jsonb_agg(jsonb_build_object('cuenta', a.cuenta, 'nombre', k.nombre, 'origen', a.origen,
                                                            'monto_crc', a.monto, 'lineas', a.lineas)
                                         order by a.cuenta nulls last, a.origen), '[]'::jsonb))
    into v_res
    from agg a left join public.pl_cuentas k on k.id = a.cuenta;
  return v_res;
end;
$function$;
revoke all on function public.fe_gastos_por_cuenta(text, date, date) from public, anon, authenticated;
grant execute on function public.fe_gastos_por_cuenta(text, date, date) to authenticated;
