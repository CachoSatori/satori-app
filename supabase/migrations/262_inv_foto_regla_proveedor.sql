-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 262 · Compras: regla por proveedor para las líneas de foto («no es inventario»)       ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del dueño (12-dic, por pop-up). En Inventario → «Líneas y costos», el bloque «Compras sin factura electrónica:
-- confirmá cada línea» se confirma UNA POR UNA (inv_foto_confirmar, 208/209/218). Muchas líneas no son inventario: son
-- pagos a proveedores de servicios sin FE (músicos, repartidores, encomiendas) o planilla. No había regla por proveedor
-- para fotos (la de gasto, fe_emisor_gasto de la 217, es por cédula y solo para FE).
--
-- Qué hace:
--   1. Tres cuentas nuevas del P&L, tipo gasto_operativo (como las que devuelve inv_cola → cuentas): «Entretenimiento»
--      (músicos y shows contratados; finance_account_id = la cuenta de música y entretenimiento si existe en la base),
--      «Delivery» (pago en efectivo al repartidor) y «Envíos» (encomiendas), sin cuenta de finanzas (como las cargadas el
--      10-dic). «on conflict do nothing»: si ya existen, no se tocan.
--   2. Tabla nueva `inv_foto_regla_proveedor`: UNA regla vigente por (local, proveedor). destino «cuenta» (todas sus líneas
--      de foto «recibo sin FE» van a esa cuenta de gasto; lo que espera una FE nunca, regla de la 209) o «no_compra» (planilla: salen de compras sin cuenta de costo, no entran a
--      costos ni a inventario). Rastro: quién, rol, cuándo, nota; baja (quién, cuándo, motivo); desde_regla (unión).
--      El proveedor es el del pago: documents.linked_movement_id → cash_movements.supplier_id (el supplier_id de la
--      recepción en fe_conciliacion), siguiendo suppliers.fusionado_en hasta el que queda (`_inv_proveedor_final`).
--   3. `inv_foto_lineas` + `regla_id` y destino «no_compra» (sin producto ni cuenta; solo con regla). Las líneas que
--      resuelve una regla quedan como una decisión más (por = quien creó la regla, en = cuándo se aplicó, regla_id).
--   4. RPC (SECURITY DEFINER, search_path fijo; permisos = los de inv_foto_confirmar: owner, contador y el manager de su
--      local por _fe_rol_compras/_fe_puede_local):
--        `inv_foto_regla_crear(local, proveedor, destino, cuenta, nota)` crea la regla y resuelve YA las líneas pendientes
--        de ese proveedor en ese local (devuelve cuántas);
--        `inv_foto_regla_quitar(id, nota)` la deshace: las líneas que resolvió vuelven a la cola (se borran sus filas de
--        inv_foto_lineas, que no tienen movimiento) y la regla queda en baja con su rastro;
--        `inv_foto_reglas_aplicar(local)` aplica las reglas vigentes a las fotos que llegaron después (idempotente; la
--        pantalla la llama al cargar, junto con inv_compras_sincronizar).
--   5. `inv_cola` (242): cuerpo letra por letra + lo marcado «262»: las fotos «recibo sin FE» de un proveedor con regla no salen
--      en la cola; cada foto trae supplier_id y proveedor_ficha (para agrupar y para el botón); listas nuevas reglas_foto
--      y reglas_foto_avisos.
--   6. Unión de proveedores (suppliers.fusionado_en, 245; herramienta de duplicados de la 231): trigger AFTER UPDATE en
--      suppliers. Al unir A en B, por local: B sin regla → la de A pasa a B (regla nueva con desde_regla, mismas líneas);
--      B con la MISMA regla → la de A se da de baja y sus líneas pasan a la de B; B con OTRA regla → la de A se da de baja
--      con motivo «conflicto_union» (aviso en inv_cola.reglas_foto_avisos 30 días) y sus líneas vuelven a la cola, donde
--      las resuelve la regla de B (manda el proveedor que queda). Límite (escrito en el PASE): solo la PRIMERA unión
--      (fusionado_en de null a algo); cambiar de destino o deshacer la unión no mueve reglas (ver PASE §1).
--
-- No toca: Caja (cash_movements, I5: solo se LEE supplier_id), pagos, documents, Bandeja, fe_conciliacion, sagrados,
-- montos, inv_movimientos, inv_foto_confirmar, inv_compras_sincronizar, fe_emisor_gasto. La regla solo decide a qué cuenta
-- va el COSTO de la línea de foto (ninguna función lee hoy inv_foto_lineas.cuenta_pl para plata).
-- Guarda (R13): inv_cola viva = la de la 242 (md5 leído en PROD en solo lectura el 12-dic, ledger 257, = repo = staging);
-- los checks de inv_foto_lineas son los de la 208; lo nuevo no existe (la tabla puede existir: la vuelta atrás la conserva).
-- Vuelta atrás: scripts/sql/262_rollback.sql. Pruebas, mutaciones y medición: scripts/sql/262_pruebas.py.

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda262$
begin
  if to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null
     or to_regprocedure('public.fe_conciliacion(text,integer)') is null or to_regprocedure('public.fe_corte_historico()') is null
     or to_regclass('public.inv_foto_lineas') is null or to_regclass('public.pl_cuentas') is null then
    raise exception '262: falta la 208/209/216: se para sin tocar nada';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'suppliers'
                  and column_name = 'fusionado_en') then
    raise exception '262: falta suppliers.fusionado_en (245): se para sin tocar nada';
  end if;
  if to_regprocedure('public.inv_foto_regla_crear(text,uuid,text,text,text)') is not null
     or to_regprocedure('public.inv_foto_regla_quitar(uuid,text)') is not null
     or to_regprocedure('public.inv_foto_reglas_aplicar(text)') is not null
     or to_regprocedure('public._inv_foto_regla_aplicar(text,uuid)') is not null
     or to_regprocedure('public._inv_proveedor_final(uuid)') is not null
     or to_regprocedure('public._inv_foto_regla_union()') is not null
     or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'inv_foto_lineas'
                 and column_name = 'regla_id') then
    raise exception '262: algo de la 262 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  if to_regclass('public.inv_foto_regla_proveedor') is not null
     and (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'inv_foto_regla_proveedor'
           and column_name in ('id', 'location_id', 'supplier_id', 'destino', 'cuenta_pl', 'nota', 'por', 'rol', 'en', 'vigente',
                               'baja_por', 'baja_en', 'motivo_baja', 'nota_baja', 'desde_regla', 'lineas_al_crear',
                               'lineas_devueltas')) <> 17 then
    raise exception '262: public.inv_foto_regla_proveedor existe con otra forma: se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.inv_cola(text)'::regprocedure) is distinct from '90ba31dc3927a61cc853629a96cc6eae' then   -- 242
    raise exception '262: public.inv_cola no es la de la 242 (md5 distinto): se para sin tocar nada';
  end if;
  if (select string_agg(conname || '=' || pg_get_constraintdef(oid), ' | ' order by conname) from pg_constraint
       where conrelid = 'public.inv_foto_lineas'::regclass and conname in ('inv_foto_lineas_destino_check', 'inv_foto_lineas_destino_chk'))
     is distinct from
     'inv_foto_lineas_destino_check=CHECK ((destino = ANY (ARRAY[''producto''::text, ''cuenta''::text]))) | '
     || 'inv_foto_lineas_destino_chk=CHECK ((((destino = ''producto''::text) AND (producto_id IS NOT NULL) AND (factor IS NOT NULL) '
     || 'AND (cantidad IS NOT NULL) AND (costo_unitario IS NOT NULL) AND (cuenta_pl IS NULL)) OR ((destino = ''cuenta''::text) '
     || 'AND (producto_id IS NULL) AND (cuenta_pl IS NOT NULL))))' then
    raise exception '262: los checks de destino de inv_foto_lineas no son los de la 208: se para sin tocar nada';
  end if;
end
$guarda262$;

-- ── 1. Cuentas nuevas del P&L (gasto operativo) ───────────────────────────────────────────────────────────────
insert into public.pl_cuentas (id, nombre, tipo, finance_account_id, activo, orden)
select x.id, x.nombre, 'gasto_operativo',
       case when x.fa is not null and exists (select 1 from public.finance_accounts f where f.id = x.fa) then x.fa end, true, x.orden
  from (values ('entretenimiento', 'Entretenimiento', 'a7500', 101),
               ('delivery',        'Delivery',        null,    102),
               ('envios',          'Envíos',          null,    103)) x(id, nombre, fa, orden)
on conflict (id) do nothing;

-- ── 2. La regla (una vigente por local y proveedor) ──────────────────────────────────────────────────────────────
create table if not exists public.inv_foto_regla_proveedor (   -- «if not exists»: la vuelta atrás la conserva (decisiones de personas)
  id               uuid        primary key default gen_random_uuid(),
  location_id      text        not null references public.locations (id),
  supplier_id      uuid        not null references public.suppliers (id),
  destino          text        not null check (destino in ('cuenta', 'no_compra')),
  cuenta_pl        text        references public.pl_cuentas (id),
  nota             text        check (nota is null or length(nota) <= 500),
  por              uuid        not null,
  rol              text        not null,
  en               timestamptz not null default now(),
  vigente          boolean     not null default true,
  baja_por         uuid,
  baja_en          timestamptz,
  motivo_baja      text        check (motivo_baja is null or motivo_baja in ('deshecha', 'union', 'conflicto_union', 'vuelta_atras')),
  nota_baja        text        check (nota_baja is null or length(nota_baja) <= 500),
  desde_regla      uuid        references public.inv_foto_regla_proveedor (id),   -- unión de proveedores: la regla de origen
  lineas_al_crear  integer     not null default 0,
  lineas_devueltas integer,
  constraint inv_foto_regla_destino_chk check ((destino = 'cuenta') = (cuenta_pl is not null)),
  constraint inv_foto_regla_baja_chk check (vigente = (baja_en is null) and vigente = (motivo_baja is null))
);
create unique index if not exists inv_foto_regla_proveedor_vigente_uq
  on public.inv_foto_regla_proveedor (location_id, supplier_id) where vigente;
comment on table public.inv_foto_regla_proveedor is
  'Mig 262. «Este proveedor no es inventario»: todas sus líneas de foto (recepciones sin FE) van a una cuenta de gasto, o «no es compra» (planilla: sin cuenta de costo). Una vigente por local y proveedor (el del pago). La escriben SOLO inv_foto_regla_crear, inv_foto_regla_quitar y el trigger de unión de proveedores.';
alter table public.inv_foto_regla_proveedor enable row level security;
drop policy if exists inv_foto_regla_leer on public.inv_foto_regla_proveedor;
create policy inv_foto_regla_leer on public.inv_foto_regla_proveedor
  for select to authenticated
  using ((select public.get_my_role()) in ('owner', 'contador')
         or ((select public.get_my_role()) = 'manager' and public.puede_ver_local(location_id)));   -- como inv_foto_lineas (208)
revoke all on table public.inv_foto_regla_proveedor from public, anon, authenticated;
grant select on table public.inv_foto_regla_proveedor to authenticated;

-- ── 3. inv_foto_lineas: regla_id y destino «no_compra» ──────────────────────────────────────────────────────────
alter table public.inv_foto_lineas add column regla_id uuid references public.inv_foto_regla_proveedor (id);
alter table public.inv_foto_lineas drop constraint inv_foto_lineas_destino_check;
alter table public.inv_foto_lineas drop constraint inv_foto_lineas_destino_chk;
alter table public.inv_foto_lineas add constraint inv_foto_lineas_destino_chk check (
    (destino = 'producto' and producto_id is not null and factor is not null and cantidad is not null and costo_unitario is not null
     and cuenta_pl is null and regla_id is null)
    or (destino = 'cuenta' and producto_id is null and cuenta_pl is not null)
    or (destino = 'no_compra' and producto_id is null and cuenta_pl is null and regla_id is not null));   -- 262: solo por regla
create index if not exists inv_foto_lineas_regla_idx on public.inv_foto_lineas (regla_id) where regla_id is not null;
comment on column public.inv_foto_lineas.regla_id is
  'Mig 262. La regla por proveedor que resolvió esta línea (null = la confirmó una persona con inv_foto_confirmar). «Deshacer» la regla borra estas filas: la línea vuelve a la cola.';
comment on table public.inv_foto_lineas is
  'Mig 208 + 262. Decisión sobre una línea leída de la foto (proveedor sin FE o FE que nunca llegó, spec §6.4): la lectura de una foto no es exacta, así que nunca cuenta sola. Si después llega la FE de esa compra, el movimiento de foto queda «reemplazado». La escriben inv_foto_confirmar (una por una) y las reglas por proveedor de la 262 (destino cuenta o no_compra, con regla_id).';

-- ── 4. El proveedor que queda (sigue fusionado_en; tope de 10 saltos) ──────────────────────────────────────────
create function public._inv_proveedor_final(p_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_id  uuid := p_id;
  v_sig uuid;
  i     int := 0;
begin
  if v_id is null then
    return null;
  end if;
  loop
    select s.fusionado_en into v_sig from public.suppliers s where s.id = v_id;
    exit when v_sig is null or i >= 10;
    v_id := v_sig;
    i := i + 1;
  end loop;
  return v_id;
end;
$function$;
revoke all on function public._inv_proveedor_final(uuid) from public, anon, authenticated;

-- ── 5. Aplicar reglas a las líneas pendientes (interna) ───────────────────────────────────────────────────────
-- Pendiente = línea de una recepción «recibo sin FE» de la conciliación (proveedor que no emite FE), con su ítem, sin
-- decisión en inv_foto_lineas. Nunca una «falta FE» (209: su costo sale de la FE). Con p_regla, solo esa regla.
-- Idempotente (índice único de inv_foto_lineas: «on conflict do nothing»). Devuelve cuántas líneas resolvió.
create function public._inv_foto_regla_aplicar(p_local text, p_regla uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_conc  jsonb := public.fe_conciliacion(p_local, 400);
  v_n     integer;
begin
  with rec as (
    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r ->> 'estado' as est,
           public._inv_proveedor_final((r ->> 'supplier_id')::uuid) as sup
      from jsonb_array_elements(coalesce(v_conc -> 'recepciones', '[]'::jsonb)) r
     -- verificador (ronda 2): SOLO «recibo sin FE». Lo que espera una FE («falta FE», vencida o no) no se resuelve por
     -- foto (regla de la 209: su costo sale de la FE); sigue en la cola avisando que espera su factura
     where r ->> 'estado' = 'recibo_sin_fe' and r ->> 'location_id' is not null
       and (p_local is null or r ->> 'location_id' = p_local)
       and r ->> 'supplier_id' is not null
  ), lin as (
    select rec.loc, rec.doc, rec.idx, it.i - 1 as item, rp.id as regla, rp.destino, rp.cuenta_pl, rp.por, rp.rol
      from rec
      join public.inv_foto_regla_proveedor rp
        on rp.vigente and rp.location_id = rec.loc and rp.supplier_id = rec.sup and (p_regla is null or rp.id = p_regla)
      join public.documents d on d.id = rec.doc
      cross join lateral (select case when jsonb_typeof(d.raw_json -> 'documentos') = 'array' then d.raw_json -> 'documentos' -> rec.idx
                                      when rec.idx = 0 then d.raw_json end as el) e
      cross join lateral jsonb_array_elements(case when jsonb_typeof(e.el -> 'items') = 'array' then e.el -> 'items' else '[]'::jsonb end)
           with ordinality it(v, i)
     where rec.idx between 0 and 20 and it.i - 1 <= 500   -- los checks de inv_foto_lineas
  ), ins as (
    insert into public.inv_foto_lineas (location_id, document_id, indice, item, destino, cuenta_pl, regla_id, por, rol)
    select lin.loc, lin.doc, lin.idx, lin.item, lin.destino, lin.cuenta_pl, lin.regla, lin.por, lin.rol from lin
    on conflict (document_id, indice, item) do nothing
    returning 1
  )
  select count(*) into v_n from ins;
  return v_n;
end;
$function$;
revoke all on function public._inv_foto_regla_aplicar(text, uuid) from public, anon, authenticated;

-- ── 6. Crear la regla (owner, contador y el manager de su local: los de inv_foto_confirmar) ──────────────────────
-- → { resultado: 'creada', regla, lineas }
create function public.inv_foto_regla_crear(p_local text, p_proveedor uuid, p_destino text, p_cuenta text default null,
                                            p_nota text default null)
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
  v_sup  record;
  v_id   uuid;
  v_n    integer;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman compras' using errcode = '42501';
  end if;
  if p_local is null or not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if p_destino is null or p_destino not in ('cuenta', 'no_compra') then
    raise exception 'Elegí una cuenta o «no es compra»' using errcode = '22023';
  end if;
  if p_destino = 'cuenta' and (p_cuenta is null or not exists (select 1 from public.pl_cuentas c where c.id = p_cuenta and c.activo
                                                                 and c.tipo = 'gasto_operativo')) then
    raise exception 'Elegí una cuenta de gasto de la lista (comida y bebida van al inventario, línea por línea)' using errcode = '22023';
  end if;
  if p_destino = 'no_compra' and p_cuenta is not null then
    raise exception '«No es compra» no lleva cuenta' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  select s.id, s.is_active, s.fusionado_en into v_sup from public.suppliers s where s.id = p_proveedor;
  if not found then
    raise exception 'Ese proveedor no existe' using errcode = '22023';
  end if;
  if v_sup.fusionado_en is not null then
    raise exception 'Ese proveedor se unió a otro: la regla va en el proveedor que quedó' using errcode = '22023';
  end if;
  -- una sola regla por local a la vez (dos toques a la vez: el segundo espera y ve la regla del primero)
  perform pg_advisory_xact_lock(hashtextextended('inv-foto-regla:' || p_local, 262));
  if exists (select 1 from public.inv_foto_regla_proveedor r where r.vigente and r.location_id = p_local and r.supplier_id = p_proveedor) then
    raise exception 'Ese proveedor ya tiene una regla en este local: deshacela primero si querés cambiarla' using errcode = '22023';
  end if;
  insert into public.inv_foto_regla_proveedor (location_id, supplier_id, destino, cuenta_pl, nota, por, rol)
  values (p_local, p_proveedor, p_destino, case when p_destino = 'cuenta' then p_cuenta end, v_nota, v_uid, v_rol)
  returning id into v_id;
  v_n := public._inv_foto_regla_aplicar(p_local, v_id);
  update public.inv_foto_regla_proveedor set lineas_al_crear = v_n where id = v_id;
  return jsonb_build_object('resultado', 'creada', 'regla', v_id, 'lineas', v_n);
end;
$function$;
revoke all on function public.inv_foto_regla_crear(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.inv_foto_regla_crear(text, uuid, text, text, text) to authenticated;
comment on function public.inv_foto_regla_crear(text, uuid, text, text, text) is
  'Mig 262. «Todo lo de este proveedor va a…»: regla por local y proveedor (cuenta de gasto o no_compra) que resuelve YA sus líneas de foto pendientes y las futuras (inv_foto_reglas_aplicar). Owner, contador y el manager de su local.';

-- ── 7. Deshacer la regla: sus líneas vuelven a la cola ──────────────────────────────────────────────────────────
-- → { resultado: 'deshecha', lineas }
create function public.inv_foto_regla_quitar(p_id uuid, p_nota text default null)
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
  v_r    record;
  v_n    integer;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager confirman compras' using errcode = '42501';
  end if;
  select r.* into v_r from public.inv_foto_regla_proveedor r where r.id = p_id;
  if not found then
    raise exception 'Esa regla no existe' using errcode = '22023';
  end if;
  if not public._fe_puede_local(v_r.location_id) then
    raise exception 'Esa regla es de otro local' using errcode = '42501';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('inv-foto-regla:' || v_r.location_id, 262));
  select r.* into v_r from public.inv_foto_regla_proveedor r where r.id = p_id for update;
  if not v_r.vigente then
    return jsonb_build_object('resultado', 'ya_estaba', 'lineas', 0);
  end if;
  delete from public.inv_foto_lineas f where f.regla_id = p_id and f.movimiento_id is null and f.destino in ('cuenta', 'no_compra');
  get diagnostics v_n = row_count;
  update public.inv_foto_regla_proveedor
     set vigente = false, baja_por = v_uid, baja_en = now(), motivo_baja = 'deshecha', nota_baja = v_nota, lineas_devueltas = v_n
   where id = p_id;
  return jsonb_build_object('resultado', 'deshecha', 'lineas', v_n);
end;
$function$;
revoke all on function public.inv_foto_regla_quitar(uuid, text) from public, anon, authenticated;
grant execute on function public.inv_foto_regla_quitar(uuid, text) to authenticated;
comment on function public.inv_foto_regla_quitar(uuid, text) is
  'Mig 262. Deshace una regla por proveedor: las líneas de foto que resolvió vuelven a la cola; la regla queda en baja con quién, cuándo y nota. Owner, contador y el manager de su local.';

-- ── 8. Aplicar las reglas a las fotos nuevas (la pantalla la llama al cargar) ────────────────────────────────────
-- → { resultado: 'ok', lineas }
create function public.inv_foto_reglas_aplicar(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_loc text;
  v_n   integer := 0;
begin
  if public._fe_rol_compras() is null or (p_local is not null and not public._fe_puede_local(p_local)) then
    raise exception 'Solo owner, contador y el manager de ese local' using errcode = '42501';
  end if;
  for v_loc in select l.id from public.locations l
                where (p_local is null or l.id = p_local) and public._fe_puede_local(l.id)
                  and exists (select 1 from public.inv_foto_regla_proveedor r where r.vigente and r.location_id = l.id)
                order by l.id loop
    perform pg_advisory_xact_lock(hashtextextended('inv-foto-regla:' || v_loc, 262));
    v_n := v_n + public._inv_foto_regla_aplicar(v_loc, null);
  end loop;
  return jsonb_build_object('resultado', 'ok', 'lineas', v_n);
end;
$function$;
revoke all on function public.inv_foto_reglas_aplicar(text) from public, anon, authenticated;
grant execute on function public.inv_foto_reglas_aplicar(text) to authenticated;
comment on function public.inv_foto_reglas_aplicar(text) is
  'Mig 262. Aplica las reglas vigentes por proveedor a las líneas de foto que llegaron después (idempotente). Owner, contador y el manager de su local.';

-- ── 9. Unión de proveedores: la regla del absorbido pasa al que queda, o avisa ───────────────────────────────────
create function public._inv_foto_regla_union()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_dest uuid := public._inv_proveedor_final(new.fusionado_en);
  r      record;
  v_b    record;
  v_nueva uuid;
  v_n    integer;
begin
  for r in select x.* from public.inv_foto_regla_proveedor x where x.vigente and x.supplier_id = new.id order by x.location_id loop
    select b.* into v_b from public.inv_foto_regla_proveedor b where b.vigente and b.location_id = r.location_id and b.supplier_id = v_dest;
    if not found then
      -- el que queda no tiene regla en ese local: la del absorbido pasa (misma decisión, mismo autor, con su origen)
      update public.inv_foto_regla_proveedor set vigente = false, baja_por = auth.uid(), baja_en = now(), motivo_baja = 'union',
             nota_baja = 'proveedor unido: la regla pasó al que queda' where id = r.id;
      insert into public.inv_foto_regla_proveedor (location_id, supplier_id, destino, cuenta_pl, nota, por, rol, en, desde_regla, lineas_al_crear)
      values (r.location_id, v_dest, r.destino, r.cuenta_pl, r.nota, r.por, r.rol, r.en, r.id, r.lineas_al_crear)
      returning id into v_nueva;
      update public.inv_foto_lineas set regla_id = v_nueva where regla_id = r.id;
    elsif v_b.destino = r.destino and v_b.cuenta_pl is not distinct from r.cuenta_pl then
      -- misma regla: sus líneas pasan a la del que queda (un «Deshacer» las devuelve todas)
      update public.inv_foto_regla_proveedor set vigente = false, baja_por = auth.uid(), baja_en = now(), motivo_baja = 'union',
             nota_baja = 'proveedor unido: el que queda tiene la misma regla' where id = r.id;
      update public.inv_foto_lineas set regla_id = v_b.id where regla_id = r.id;
    else
      -- otra regla: manda la del que queda; las líneas del absorbido vuelven a la cola (las resuelve la regla del que queda
      -- al aplicar) y queda el aviso 30 días en inv_cola.reglas_foto_avisos
      delete from public.inv_foto_lineas f where f.regla_id = r.id and f.movimiento_id is null and f.destino in ('cuenta', 'no_compra');
      get diagnostics v_n = row_count;
      update public.inv_foto_regla_proveedor set vigente = false, baja_por = auth.uid(), baja_en = now(), motivo_baja = 'conflicto_union',
             nota_baja = 'proveedor unido a uno con otra regla: manda la del que queda', lineas_devueltas = v_n
       where id = r.id;
    end if;
  end loop;
  return null;
end;
$function$;
revoke all on function public._inv_foto_regla_union() from public, anon, authenticated;
drop trigger if exists trg_inv_foto_regla_union on public.suppliers;
create trigger trg_inv_foto_regla_union
  after update of fusionado_en on public.suppliers
  for each row when (old.fusionado_en is null and new.fusionado_en is not null)
  execute function public._inv_foto_regla_union();

-- ── 10. inv_cola: cuerpo de la 242 + los cambios marcados «262» ─────────────────────────────────────────────────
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
    select r ->> 'location_id' as loc, (r ->> 'document_id')::uuid as doc, (r ->> 'indice')::int as idx, r, it.v as item, it.i - 1 as item_i,
           public._inv_proveedor_final((r ->> 'supplier_id')::uuid) as sup   -- 262: el proveedor del pago (el que queda, si se unió)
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
       -- 262: un proveedor con regla vigente en el local («no es inventario» / «no es compra») no deja líneas en la cola: las
       -- resuelve inv_foto_reglas_aplicar con su rastro (la pantalla la llama al cargar)
       and not (r ->> 'estado' = 'recibo_sin_fe'   -- 262: lo que espera FE sigue en la cola (avisa que espera su factura)
                and exists (select 1 from public.inv_foto_regla_proveedor rp
                             where rp.vigente and rp.location_id = r ->> 'location_id'
                               and rp.supplier_id = public._inv_proveedor_final((r ->> 'supplier_id')::uuid)))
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
                 'total', public.fe_num(f.item ->> 'total'),
                 'supplier_id', f.sup, 'proveedor_ficha', (select s.name from public.suppliers s where s.id = f.sup))   -- 262
                 order by f.r ->> 'fecha' desc, f.doc, f.idx, f.item_i) from fotos f), '[]'::jsonb),
    -- 262: reglas vigentes «todo lo de este proveedor va a…» (y los avisos de la unión de proveedores, 30 días)
    'reglas_foto', coalesce((select jsonb_agg(jsonb_build_object('id', rp.id, 'location_id', rp.location_id,
                 'supplier_id', rp.supplier_id, 'proveedor', s.name, 'destino', rp.destino, 'cuenta', rp.cuenta_pl,
                 'en', rp.en, 'rol', rp.rol, 'nota', rp.nota, 'desde_regla', rp.desde_regla,
                 'lineas', (select count(*) from public.inv_foto_lineas fl where fl.regla_id = rp.id))
                 order by rp.location_id, lower(s.name), rp.id)
               from public.inv_foto_regla_proveedor rp join public.suppliers s on s.id = rp.supplier_id
              where rp.vigente and rp.location_id in (select id from locs)), '[]'::jsonb),
    'reglas_foto_avisos', coalesce((select jsonb_agg(jsonb_build_object('id', rp.id, 'location_id', rp.location_id,
                 'supplier_id', rp.supplier_id, 'proveedor', s.name, 'nota_baja', rp.nota_baja, 'baja_en', rp.baja_en)
                 order by rp.baja_en desc, rp.id)
               from public.inv_foto_regla_proveedor rp join public.suppliers s on s.id = rp.supplier_id
              where not rp.vigente and rp.motivo_baja = 'conflicto_union' and rp.baja_en > now() - interval '30 days'
                and rp.location_id in (select id from locs)), '[]'::jsonb),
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
                 'regla_unidad', r.unidad, 'regla_id', r.id)   -- 242: para «Es producto, está bien»
                 order by r.location_id, z.emisor_nombre, p.nombre, r.id)
               from (select lk.loc, lk.prov, lk.llave, min(lk.clase) as clase, count(*) as n, max(lk.emisor_nombre) as emisor_nombre
                       from lk where lk.clase is not null group by lk.loc, lk.prov, lk.llave) z
               join public.inv_linea_producto r on r.vigente and r.location_id = z.loc and r.proveedor = z.prov and r.llave = z.llave
               join public.inv_productos p on p.id = r.producto_id
              -- 242: la regla que owner o contador ya revisaron («Es producto, está bien») sale de la lista
              where not exists (select 1 from public.inv_servicio_producto_revisado v where v.vigente and v.regla_id = r.id)), '[]'::jsonb),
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
  'Mig 262 (sobre la 242). Cola de compras: grupos = líneas sin asociar desde el corte FE; historico = anteriores al corte (D6); sin las líneas de un emisor de gasto (§3.4); gastos_emisor = decisiones vigentes; servicios_producto sin las reglas revisadas; fotos sin las de un proveedor con regla vigente (262), con supplier_id; reglas_foto y reglas_foto_avisos (262). Owner, contador y el manager de su local.';
