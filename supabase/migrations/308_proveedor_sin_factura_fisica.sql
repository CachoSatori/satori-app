-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 308 · Proveedor «sin factura física»: Facturas sueltas espera el pago, no la foto      ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Pedido del dueño (22-dic, en el hilo de Facturas sueltas): hay proveedores que
--   casi nunca traen factura física (una ferretería a crédito que se paga por transferencia cada ~20 días, cuando llegamos al
--   límite; un comercio que se paga con tarjeta de crédito y no da comprobante). Sus facturas electrónicas caían en
--   «Facturas sueltas · Sin foto, 3 días o más» aunque nunca van a tener foto. «Que el aviso no las cuente como sin foto y
--   avise solo si pasan X días sin pago unido.»
--
-- QUÉ HACE
--   1. proveedor_sin_factura_fisica: la marca por proveedor, como bitácora (una fila por cambio; la vigente manda), con los
--      días de espera (7 a 90; 30 si no se dice). RLS: leen owner, manager, cajero y contador; nadie escribe directo.
--   2. proveedor_sin_factura_fisica_marcar(proveedor, activo, dias, nota): SOLO owner (como la marca de la 272). Cada cambio
--      deja una línea en suppliers_bitacora (columna sin_factura_fisica).
--   3. _fe_sueltas_calc (274) se reemplaza con guarda md5 (R13): una factura de un proveedor MARCADO no entra como «sin foto»
--      a los 3 días sino recién cuando pasaron los días de la marca desde la emisión, siempre sin pago unido (D1 de la 274:
--      con pago unido nunca avisa). Mismo caso («sin_foto»), así «Más tarde», «Descartar» y «Deshacer» siguen iguales y las
--      tablas de decisiones no cambian. Sin marca, todo igual que hoy.
--   4. fe_sueltas (274) se reemplaza con guarda md5: cada fila abierta suma «sin_papel» (true si el proveedor tiene la marca)
--      y «dias_aviso» (los días de la marca; null sin marca). Lo demás, igual.
--   5. fe_sueltas_resumen (274) se reemplaza con guarda md5: «sin_foto» cuenta solo las de proveedores SIN marca y suma
--      «sin_pago» (las de proveedores marcados). «viejas» (número en rojo): una con marca cuenta si pasó una semana más que
--      sus días de espera; «viejas_sin_pago» dice cuántas de esas son de proveedores marcados (el Inicio no les puede decir
--      «de más de 7 días»). «total» y «emisor», igual. Una app vieja sigue andando (lee total, sin_foto, emisor y viejas).
--   6. Unión de proveedores (suppliers.fusionado_en, 245): disparador como el de la 262. Al unir A (marcado) en B:
--      · B sin ninguna decisión → la marca pasa a B SOLO si B no tiene facturas que ya avisan (decisión del dueño, 22-dic: una
--        unión nunca apaga un aviso sola). «Ya avisa» = sale de _fe_sueltas_calc, la misma cuenta de la tarjeta del Inicio
--        (sin foto a los 3 días, sin pago unido); una con «Más tarde» también frena, porque iba a volver a avisar.
--      · B marcado con otros días → queda el plazo MÁS CORTO (avisa antes) · B con la marca SACADA por el dueño → sigue sin marca.
--      · Al revés también: si A tiene facturas que hoy avisan y el plazo que le queda a B (o su marca de la 272) las callaría, la
--        unión NO se hace: error que dice cuántas son y qué hacer. Nada cambia.
--      · La une alguien que no puede marcar en la ficha (el contador, por la API) → no se mueve ninguna marca.
--      Si no pasa, la de A queda como estaba y la bitácora de B dice por qué. Si pasa, la fila es de quien unió (sin usuario =
--      «sistema», el script firmado). No toca pagos ni Caja. Límite (como la 262): solo la primera unión; deshacerla no mueve marcas.
-- Reaplicar después de 308_rollback.sql: la tabla quedó como rastro; se usa la misma, con sus marcas.
-- NO toca: fe_conciliacion, la 272 (su exclusión sigue), _fe_suelta_validar, fe_suelta_posponer, fe_suelta_descartar,
--   fe_suelta_deshacer, fe_suelta_estado, el disparador de la 288, las tablas de decisiones, sagrados, cash_movements (I5),
--   pg_net. Guarda (R13): md5 sin espacios de los cuerpos VIVOS leídos en PROD y en staging (solo lectura, 22-dic, iguales).
-- Vuelta atrás: scripts/sql/308_rollback.sql. Pruebas: scripts/sql/308_pruebas.py. PASE: docs/pases/PASE-308-proveedor-sin-factura-fisica.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda308$
declare
  f record;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '308') then
    raise exception '308: la 308 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '288') then
    raise exception '308: falta la 288 en el ledger: se para sin tocar nada';
  end if;
  for f in select * from (values
      ('public._fe_sueltas_calc(text)',  '0a1045dc498a8ecf323a0b8df7ea8931'),
      ('public.fe_sueltas(text)',        '350c50a28f288b91921883fcc079f3dc'),
      ('public.fe_sueltas_resumen()',    '71a668651dd096b67fa21a9e426c1aa4'),
      ('public.fe_conciliacion(text,integer)', '7d8d2d4acc86b578799a6570f55d6263')) x(fn, md5) loop
    if to_regprocedure(f.fn) is null
       or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = to_regprocedure(f.fn)) is distinct from f.md5 then
      raise exception '308: % no es la esperada (md5 distinto o falta): se para sin tocar nada', f.fn;
    end if;
  end loop;
  if to_regclass('public.suppliers_bitacora') is null or to_regclass('public.proveedor_fe_pendiente_marca') is null
     or to_regprocedure('public._inv_proveedor_final(uuid)') is null then
    raise exception '308: falta algo de la 215/262/272: se para sin tocar nada';
  end if;
  -- la tabla puede estar (la deja 308_rollback.sql con las marcas), pero tiene que ser la misma
  if to_regclass('public.proveedor_sin_factura_fisica') is not null
     and (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then '!' else '' end, ',' order by a.attnum)
            from pg_attribute a where a.attrelid = to_regclass('public.proveedor_sin_factura_fisica') and a.attnum > 0 and not a.attisdropped)
         is distinct from 'id bigint!,supplier_id uuid!,activo boolean!,dias integer!,desde timestamp with time zone!,por uuid,rol text!,nota text,vigente boolean!,reemplazada_en timestamp with time zone' then
    raise exception '308: la tabla proveedor_sin_factura_fisica ya existe y no es la de la 308: se para sin tocar nada';
  end if;
  if to_regprocedure('public.proveedor_sin_factura_fisica_marcar(uuid,boolean,integer,text)') is not null
     or to_regprocedure('public._sin_factura_fisica_union()') is not null or to_regprocedure('public._fe_sueltas_avisan()') is not null then
    raise exception '308: ya existe alguna función de la 308: se para sin tocar nada';
  end if;
end
$guarda308$;

-- ── 1. La marca del proveedor (bitácora: una fila por cambio) ───────────────────────────────────────────────────────
create table if not exists public.proveedor_sin_factura_fisica (
  id             bigint generated always as identity primary key,
  supplier_id    uuid not null references public.suppliers (id) on delete cascade,
  activo         boolean not null,
  dias           integer not null default 30 check (dias between 7 and 90),
  desde          timestamptz not null default now(),
  por            uuid references public.profiles (id),   -- null = sistema (una unión por script)
  rol            text not null,
  nota           text check (nota is null or length(nota) <= 500),
  vigente        boolean not null default true,
  reemplazada_en timestamptz,
  constraint proveedor_sin_factura_fisica_por_chk check (por is not null or rol = 'sistema'),
  constraint proveedor_sin_factura_fisica_vigente_chk check (vigente = (reemplazada_en is null))
);
create unique index if not exists proveedor_sin_factura_fisica_vigente_uq on public.proveedor_sin_factura_fisica (supplier_id) where vigente;
alter table public.proveedor_sin_factura_fisica enable row level security;
revoke all on public.proveedor_sin_factura_fisica from public, anon, authenticated;
grant select on public.proveedor_sin_factura_fisica to authenticated;
drop policy if exists proveedor_sin_factura_fisica_leer on public.proveedor_sin_factura_fisica;
create policy proveedor_sin_factura_fisica_leer on public.proveedor_sin_factura_fisica for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'manager', 'cajero', 'contador'));
comment on table public.proveedor_sin_factura_fisica is
  'Mig 308. Marca «Se paga sin factura física» por proveedor: una fila por cambio (la vigente manda; activo = puesta). Facturas sueltas no pide foto de sus facturas: avisa si pasan «dias» desde la emisión sin pago unido. Solo la escribe proveedor_sin_factura_fisica_marcar (owner).';

-- ── 2. Poner o sacar la marca (solo owner) ──────────────────────────────────────────────────────────────────────────
create function public.proveedor_sin_factura_fisica_marcar(p_supplier uuid, p_activo boolean, p_dias integer default 30,
                                                           p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := (select public.get_my_role())::text;
  v_s    public.suppliers%rowtype;
  v_ant  public.proveedor_sin_factura_fisica%rowtype;
  v_dias integer := coalesce(p_dias, 30);
  v_id   bigint;
  v_desde timestamptz;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'SOLO_DUENO: la marca «se paga sin factura física» la pone o la saca el dueño' using errcode = '42501';
  end if;
  if p_supplier is null or p_activo is null then
    raise exception 'proveedor_sin_factura_fisica_marcar: faltan datos' using errcode = '22023';
  end if;
  if v_dias not between 7 and 90 then
    raise exception 'DIAS_INVALIDOS: los días de espera van de 7 a 90' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('sin-factura-fisica:' || p_supplier::text, 308));
  select * into v_s from public.suppliers s where s.id = p_supplier;
  if not found then
    raise exception 'No existe ese proveedor' using errcode = '22023';
  end if;
  if p_activo and (not v_s.is_active or v_s.fusionado_en is not null) then
    raise exception 'PROVEEDOR_INACTIVO: ese proveedor está dado de baja o unido a otro' using errcode = '22023';
  end if;
  select * into v_ant from public.proveedor_sin_factura_fisica m where m.supplier_id = p_supplier and m.vigente;
  if found and v_ant.activo = p_activo and (not p_activo or v_ant.dias = v_dias) then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', p_activo, 'dias', case when p_activo then v_ant.dias end, 'desde', v_ant.desde);
  end if;
  if not found and not p_activo then
    return jsonb_build_object('resultado', 'sin_cambio', 'activo', false, 'dias', null, 'desde', null);
  end if;
  update public.proveedor_sin_factura_fisica m set vigente = false, reemplazada_en = now()
   where m.supplier_id = p_supplier and m.vigente;
  insert into public.proveedor_sin_factura_fisica (supplier_id, activo, dias, por, rol, nota)
  values (p_supplier, p_activo, case when p_activo then v_dias else coalesce(v_ant.dias, 30) end, v_uid, v_rol, nullif(btrim(left(p_nota, 500)), ''))
  returning id, desde into v_id, v_desde;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (p_supplier, v_s.name, 'cambio', 'sin_factura_fisica',
          case when v_ant.id is not null and v_ant.activo then 'si · ' || v_ant.dias || ' días' else 'no' end,
          case when p_activo then 'si · ' || v_dias || ' días' else 'no' end, v_uid, v_rol);
  return jsonb_build_object('resultado', case when not p_activo then 'desmarcado' when v_ant.id is not null and v_ant.activo then 'cambiado' else 'marcado' end,
                            'activo', p_activo, 'dias', case when p_activo then v_dias end, 'desde', v_desde, 'id', v_id);
end;
$function$;
revoke all on function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text) from public, anon, authenticated;
grant execute on function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text) to authenticated;
comment on function public.proveedor_sin_factura_fisica_marcar(uuid, boolean, integer, text) is
  'Mig 308. Pone (activo true, con los días de espera: 7 a 90) o saca la marca «Se paga sin factura física» de un proveedor. Solo owner. Deja la fila vieja como no vigente y una línea en suppliers_bitacora (columna sin_factura_fisica). Vale para todas sus facturas, también las ya llegadas.';

-- ── 2 bis. Unión de proveedores: la marca pasa al que queda y ningún aviso se apaga solo ──────────────────────────────
-- Las facturas que hoy avisan, también las de «Más tarde». Es la cuenta del Inicio, que pide un usuario:
-- sin usuario (script, que ya lee todo) la hace como un dueño activo, solo para esta lectura. La usan el disparador y el script de unión.
create function public._fe_sueltas_avisan()
returns table (comprobante_id uuid, supplier_id uuid, dias integer)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_claims text := current_setting('request.jwt.claims', true);
  v_dueno  uuid;
begin
  if public._proveedor_rol() = 'sistema' then
    select p.id into v_dueno from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1;
    if v_dueno is null then
      raise exception 'SIN_DUENO: no hay ningún dueño activo y sin él no se puede revisar qué facturas avisan: no se unió nada. Activá uno y probá de nuevo'
        using errcode = 'P0001';
    end if;
    perform set_config('request.jwt.claims', json_build_object('sub', v_dueno, 'role', 'authenticated')::text, true);
  end if;
  return query select x.comprobante_id, x.supplier_id, x.dias from public._fe_sueltas_calc(null) x;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end;
$function$;
revoke all on function public._fe_sueltas_avisan() from public, anon, authenticated;
comment on function public._fe_sueltas_avisan() is
  'Mig 308. Interna: las facturas que hoy avisan en Facturas sueltas (también las pospuestas), para que una unión de proveedores no apague ninguna.';

create function public._sin_factura_fisica_union()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_dest   uuid := public._inv_proveedor_final(new.fusionado_en);
  v_rol    text := public._proveedor_rol();   -- el de quien une; «sistema» = script sin usuario
  v_a      public.proveedor_sin_factura_fisica%rowtype;
  v_b      public.proveedor_sin_factura_fisica%rowtype;
  v_antes  text;
  v_no     text;
  v_dias   integer;
  v_n      integer;
  v_fin    integer;   -- los días que va a esperar el que queda; null = sin marca (3 días)
  v_272    boolean;   -- el que queda genera su pendiente (272): sus facturas no avisan nunca
begin
  if v_dest is null or v_dest = new.id then
    return null;
  end if;
  -- el mismo candado de proveedor_sin_factura_fisica_marcar, siempre en el mismo orden
  perform pg_advisory_xact_lock(hashtextextended('sin-factura-fisica:' || least(new.id, v_dest)::text, 308));
  perform pg_advisory_xact_lock(hashtextextended('sin-factura-fisica:' || greatest(new.id, v_dest)::text, 308));
  select * into v_a from public.proveedor_sin_factura_fisica m where m.supplier_id = new.id and m.vigente and m.activo;
  select * into v_b from public.proveedor_sin_factura_fisica m where m.supplier_id = v_dest and m.vigente;
  v_antes := case when v_b.id is not null and v_b.activo then 'si · ' || v_b.dias || ' días' else 'no' end;

  -- 1. ¿pasa la marca del absorbido? v_no = por qué no
  if v_a.id is null then
    null;
  elsif v_rol not in ('owner', 'sistema') then
    v_no := 'la pone solo el dueño';   -- quien no puede marcar en la ficha tampoco mueve la marca uniendo
  elsif v_b.id is not null and not v_b.activo then
    v_no := 'el dueño se la había sacado';
  elsif v_b.id is null then
    select count(*) into v_n from public._fe_sueltas_avisan() x where x.supplier_id = v_dest;
    if v_n > 0 then
      v_no := v_n || case when v_n = 1 then ' factura ya avisa' else ' facturas ya avisan' end;
    end if;
  end if;

  -- 2. al revés: ¿el plazo con que se queda el que queda calla facturas del absorbido que hoy avisan? Entonces no se une
  v_fin := case when v_a.id is not null and v_no is null then least(v_a.dias, v_b.dias) when v_b.activo then v_b.dias end;
  v_272 := exists (select 1 from public.proveedor_fe_pendiente_marca m where m.supplier_id = v_dest and m.vigente and m.activo);
  if v_fin is not null or v_272 then
    select count(*) into v_n from public._fe_sueltas_avisan() x where x.supplier_id = new.id and (v_272 or x.dias < v_fin);
    if v_n > 0 then
      raise exception 'UNION_APAGA_AVISOS: no se unió. Facturas de «%» que hoy avisan en «Facturas sueltas» y dejarían de avisar: %. Motivo: «%» %. Qué hacer: resolver esas facturas primero, o que el dueño le %',
        new.name, v_n, (select s.name from public.suppliers s where s.id = v_dest),
        case when v_272 then 'tiene la marca «Factura solo electrónica»' else 'espera ' || v_fin || ' días' end,
        case when v_272 then 'saque esa marca en su ficha' else 'saque la marca «Se paga sin factura física» o le baje el plazo en su ficha' end
        using errcode = 'P0001';
    end if;
  end if;

  if v_a.id is null then
    return null;   -- el absorbido no tenía la marca: la del que queda no cambia
  end if;
  if v_no is not null then
    insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
    select v_dest, s.name, 'cambio', 'sin_factura_fisica', v_antes, v_antes || ' · no pasó la marca al unir: ' || v_no, auth.uid(), v_rol
      from public.suppliers s where s.id = v_dest;
    return null;   -- la del absorbido queda como estaba
  end if;

  update public.proveedor_sin_factura_fisica m set vigente = false, reemplazada_en = now() where m.id = v_a.id;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (new.id, new.name, 'cambio', 'sin_factura_fisica', 'si · ' || v_a.dias || ' días', 'no · unido a otro proveedor', auth.uid(), v_rol);
  v_dias := least(v_a.dias, v_b.dias);   -- least ignora el null: sin marca en el que queda, los días del absorbido
  if v_b.dias = v_dias then
    return null;   -- ya espera eso o menos
  end if;
  update public.proveedor_sin_factura_fisica m set vigente = false, reemplazada_en = now() where m.id = v_b.id;
  insert into public.proveedor_sin_factura_fisica (supplier_id, activo, dias, por, rol, nota)
  values (v_dest, true, v_dias, auth.uid(), v_rol, 'Pasó al unir proveedores');
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  select v_dest, s.name, 'cambio', 'sin_factura_fisica', v_antes, 'si · ' || v_dias || ' días · al unir proveedores', auth.uid(), v_rol
    from public.suppliers s where s.id = v_dest;
  return null;
end;
$function$;
revoke all on function public._sin_factura_fisica_union() from public, anon, authenticated;
create trigger trg_sin_factura_fisica_union
  after update of fusionado_en on public.suppliers
  for each row when (old.fusionado_en is null and new.fusionado_en is not null)
  execute function public._sin_factura_fisica_union();
comment on function public._sin_factura_fisica_union() is
  'Mig 308. Al unir un proveedor en otro (fusionado_en), la marca «Se paga sin factura física» del absorbido pasa al que queda solo si ese no tiene facturas que ya avisan en Facturas sueltas y si une el dueño (o un script). Con las dos marcas queda el plazo más corto; si el dueño se la había sacado al que queda, sigue sin marca. Si no pasa, la bitácora dice por qué. Si la marca del que queda callaría facturas del absorbido que hoy avisan, la unión no se hace.';

-- ── 3. El cálculo: con la marca, espera los días de la marca (sin pago unido) en lugar de 3 ─────────────────────────
create or replace function public._fe_sueltas_calc(p_local text)
returns table (comprobante_id uuid, location_id text, caso text, emisor_cedula text, emisor_nombre text, consecutivo text,
               clave_fin text, fecha_emision date, moneda text, total numeric, dias integer, supplier_id uuid)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  v_desde date;
  v_locs  text[] := coalesce(public.mis_locales_estricto(), array[]::text[]);
  v_conc  jsonb;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  if p_local is not null and not (p_local = any (v_locs)) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if cardinality(v_locs) = 0 then
    return;   -- usuario sin local: no ve nada (D-G28-3)
  end if;
  v_desde := greatest(coalesce((select a.sueltas_desde from public.fe_ajustes a where a.id), v_hoy - 14), v_hoy - 400);
  v_conc := public.fe_conciliacion(p_local, least(400, greatest(120, v_hoy - v_desde)));
  return query
  with c as materialized (
    select (x ->> 'id')::uuid as id, x ->> 'tipo' as tipo, x ->> 'location_id' as loc, x ->> 'estado' as estado,
           nullif(x ->> 'emisor_cedula', '') as ced, x ->> 'emisor_nombre' as nom, x ->> 'consecutivo' as consec,
           x ->> 'clave_fin' as cf, (x ->> 'fecha_emision')::date as fem, x ->> 'moneda' as mon, (x ->> 'total')::numeric as tot,
           nullif(x ->> 'supplier_id', '')::uuid as sup, x ->> 'pago_movimiento' as pago
      from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) x
  ),
  c1 as materialized (
    select c.* from c
     where c.tipo in ('factura', 'tiquete', 'factura_compra')
       and c.loc is not null and c.loc = any (v_locs) and (p_local is null or c.loc = p_local)
       and c.fem >= v_desde
       and c.pago is null                                                        -- D1: unida a un pago no avisa
       and c.estado in ('espera_recepcion', 'fe_sin_recepcion', 'servicio_por_confirmar')
  ),
  k as materialized (
    select z.ced, public._fe_emisor_con_destino(z.ced) as con_destino from (select distinct c1.ced from c1 where c1.ced is not null) z
  ),
  sp as materialized (                                                          -- 308: «se paga sin factura física»
    select m.supplier_id, m.dias from public.proveedor_sin_factura_fisica m where m.vigente and m.activo
  )
  select c1.id, c1.loc,
         case when not k.con_destino then 'emisor' else 'sin_foto' end,
         c1.ced, c1.nom, c1.consec, c1.cf, c1.fem, c1.mon, c1.tot, (v_hoy - c1.fem)::integer, c1.sup
    from c1 join k on k.ced = c1.ced
    left join sp on sp.supplier_id = c1.sup
   where (not k.con_destino)                                                     -- caso 1: apenas llega
      or (k.con_destino and c1.sup is not null                                   -- caso 2: con proveedor
          and c1.estado in ('espera_recepcion', 'fe_sin_recepcion')
          and v_hoy - c1.fem >= coalesce(sp.dias, 3)                             -- 308: con la marca, sus días (sin pago unido)
          and not exists (select 1 from public.proveedor_fe_pendiente_marca m      -- 272: genera su pendiente
                           where m.supplier_id = c1.sup and m.vigente and m.activo));
end
$$;

-- ── 4. La lista de un local: cada fila dice si el proveedor tiene la marca ───────────────────────────────────────────
create or replace function public.fe_sueltas(p_local text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
begin
  if v_rol is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  if p_local is null or not public.puede_ver_local_estricto(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  return (
    with s as materialized (select * from public._fe_sueltas_calc(p_local)),
    v as (
      select a.comprobante_id, count(*) filter (where a.accion = 'posponer' and a.baja is distinct from 'deshecha') as veces
        from public.fe_aviso_suelta a where a.comprobante_id in (select s.comprobante_id from s) group by a.comprobante_id
    ),
    abiertas as (
      select s.*, coalesce(v.veces, 0) as veces, sp.dias as dias_aviso                -- 308: la marca del proveedor
        from s left join v on v.comprobante_id = s.comprobante_id
        left join public.proveedor_sin_factura_fisica sp on s.caso = 'sin_foto' and sp.supplier_id = s.supplier_id and sp.vigente and sp.activo
       where public._fe_suelta_pospuesta(s.comprobante_id) is null
    ),
    res as (
      select a.*, k.consecutivo as consec, right(k.clave, 10) as cf, coalesce(k.emisor_nombre, k.emisor_nombre_comercial) as nom,
             k.emisor_cedula as ced, (k.fecha_emision at time zone 'America/Costa_Rica')::date as fem, k.moneda as mon,
             k.total_comprobante as tot,
             (select p.full_name from public.profiles p where p.id = a.por) as por_nombre
        from public.fe_aviso_suelta a join public.fe_comprobantes k on k.id = a.comprobante_id
       where a.location_id = p_local and a.vigente
         and ((a.accion = 'posponer' and a.hasta > v_hoy)
              or (a.accion = 'descartar' and a.en >= now() - interval '30 days'
                  and ((a.caso = 'sin_foto' and exists (select 1 from public.fe_cruces x where x.id = a.ref_cruce and x.vigente and x.decision = 'descartar'))
                       or (a.caso = 'emisor' and exists (select 1 from public.fe_emisor_destino d where d.id = a.ref_destino and d.vigente)))))
    )
    select jsonb_build_object(
      'hoy', v_hoy, 'rol', v_rol, 'local', p_local,
      'desde', greatest(coalesce((select x.sueltas_desde from public.fe_ajustes x where x.id), v_hoy - 14), v_hoy - 400),
      'abiertas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', a.comprobante_id, 'caso', a.caso, 'emisor_nombre', a.emisor_nombre, 'emisor_cedula', a.emisor_cedula,
          'consecutivo', a.consecutivo, 'clave_fin', a.clave_fin, 'fecha_emision', a.fecha_emision, 'moneda', a.moneda,
          'total', a.total, 'dias', a.dias, 'veces_pospuesta', a.veces,
          'sin_papel', a.dias_aviso is not null, 'dias_aviso', a.dias_aviso,
          'puede_descartar', a.caso = 'sin_foto' or v_rol in ('owner', 'contador'))
          order by a.caso desc, a.fecha_emision, a.comprobante_id) from abiertas a), '[]'::jsonb),
      'resueltas', coalesce((select jsonb_agg(jsonb_build_object(
          'decision_id', r.id, 'id', r.comprobante_id, 'caso', r.caso, 'accion', r.accion, 'hasta', r.hasta,
          'veces_pospuesta', r.veces_pospuesta, 'motivo', r.motivo, 'nota', r.nota, 'por_nombre', r.por_nombre, 'rol', r.rol, 'en', r.en,
          'emisor_nombre', r.nom, 'emisor_cedula', r.ced, 'consecutivo', r.consec, 'clave_fin', r.cf, 'fecha_emision', r.fem,
          'moneda', r.mon, 'total', r.tot,
          'puede_deshacer', not (r.accion = 'descartar' and r.caso = 'emisor') or v_rol in ('owner', 'contador'))
          order by r.en desc, r.id) from res r), '[]'::jsonb)));
end
$$;

-- ── 5. La tarjeta del Inicio: «sin_pago» aparte ──────────────────────────────────────────────────────────────────
create or replace function public.fe_sueltas_resumen()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null then
    raise exception 'Lo ven el dueño, el contador y el encargado' using errcode = '42501';
  end if;
  return (
    with s0 as materialized (
      select * from public._fe_sueltas_calc(null) x where public._fe_suelta_pospuesta(x.comprobante_id) is null
    ),
    s as (                                                                       -- 308: la marca del proveedor
      select s0.*, sp.dias as dias_aviso from s0
        left join public.proveedor_sin_factura_fisica sp on s0.caso = 'sin_foto' and sp.supplier_id = s0.supplier_id and sp.vigente and sp.activo
    ),
    l as (
      select s.location_id, count(*) as total, count(*) filter (where s.caso = 'sin_foto' and s.dias_aviso is null) as sin_foto,
             count(*) filter (where s.dias_aviso is not null) as sin_pago,
             count(*) filter (where s.caso = 'emisor') as emisor, count(*) filter (where s.dias > coalesce(s.dias_aviso, 0) + 7) as viejas,
             count(*) filter (where s.dias > s.dias_aviso + 7) as viejas_sin_pago
        from s group by s.location_id
    )
    select jsonb_build_object(
      'total', coalesce(sum(l.total), 0), 'sin_foto', coalesce(sum(l.sin_foto), 0), 'sin_pago', coalesce(sum(l.sin_pago), 0),
      'emisor', coalesce(sum(l.emisor), 0), 'viejas', coalesce(sum(l.viejas), 0),
      'viejas_sin_pago', coalesce(sum(l.viejas_sin_pago), 0),
      'locales', coalesce(jsonb_agg(jsonb_build_object('location_id', l.location_id, 'total', l.total, 'sin_foto', l.sin_foto,
                                                       'sin_pago', l.sin_pago, 'emisor', l.emisor, 'viejas', l.viejas,
                                                       'viejas_sin_pago', l.viejas_sin_pago) order by l.location_id)
                          filter (where l.location_id is not null), '[]'::jsonb))
      from l);
end
$$;

comment on function public.fe_sueltas(text) is
  'Mig 274 (308: cada abierta dice sin_papel y dias_aviso). Facturas electrónicas sueltas de un local (caso emisor: no conocemos al emisor; caso sin_foto: con proveedor, sin foto hace 3 días, o sin pago unido pasados los días de la marca «sin factura física» de la 308) + «Resueltas (30 días)». Owner y contador cualquier local; manager el suyo. Solo lectura.';
comment on function public.fe_sueltas_resumen() is
  'Mig 274 (308: sin_pago aparte). Tarjeta del Inicio: cuántas facturas sueltas (sin las pospuestas) por local: sin foto, sin pago (proveedores «sin factura física»), de un emisor que no conocemos y viejas (más de 7 días; con la marca, 7 días más que su espera: esas, aparte, en viejas_sin_pago). Solo lectura.';

-- ── 6. Huella ──────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella308$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('fe_sueltas', 'fe_sueltas_resumen', '_fe_sueltas_calc', 'proveedor_sin_factura_fisica_marcar',
                                                        '_sin_factura_fisica_union', '_fe_sueltas_avisan')
                and (not p.prosecdef or p.proconfig is null or not ('search_path=public, pg_temp' = any (p.proconfig))
                     or has_function_privilege('anon', p.oid, 'execute'))) then
    raise exception '308: alguna función no es SECURITY DEFINER con search_path fijo, o anon la puede ejecutar';
  end if;
  if has_function_privilege('authenticated', 'public._fe_sueltas_calc(text)', 'execute')
     or has_function_privilege('authenticated', 'public._fe_sueltas_avisan()', 'execute')
     or has_function_privilege('authenticated', 'public._sin_factura_fisica_union()', 'execute') then
    raise exception '308: _fe_sueltas_calc, _fe_sueltas_avisan o _sin_factura_fisica_union quedó ejecutable por authenticated';
  end if;
  if not has_function_privilege('authenticated', 'public.fe_sueltas(text)', 'execute')
     or not has_function_privilege('authenticated', 'public.fe_sueltas_resumen()', 'execute') then
    raise exception '308: fe_sueltas o fe_sueltas_resumen perdieron el grant a authenticated';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure) is distinct from '7d8d2d4acc86b578799a6570f55d6263' then
    raise exception '308: fe_conciliacion cambió (no debía tocarse)';
  end if;
end
$huella308$;

commit;
