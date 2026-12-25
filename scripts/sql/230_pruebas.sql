-- 230_pruebas · apagar «Revisión» en la fuente (mig 230, SPEC-flujo-compras-stock PR 9).
-- Transacción que termina en ROLLBACK: no deja nada. Local ficticio 'prueba-230', «Proveedor de prueba 230», usuarios,
-- cuentas y montos inventados. Necesita una base CON la 040 y la 042 y SIN la 230: staging o un Postgres 16 local armado
-- con `HASTA=229 bash scripts/sql/local_armar_base.sh <base>`. Se arma y se corre con scripts/sql/230_pruebas.py.
-- Nunca contra PROD.
-- MARCADORES (los llena el .py): la migración (rota a propósito con --mutar) · la migración y la vuelta atrás como texto.
-- Escenario: el cajero de prueba confirma un pago a proveedor con foto (insert pendiente → foto enlazada → aprobado),
-- igual que Caja → «➕ Agregar». ANTES de la 230 eso crea una tarea (control: la prueba sabe ver la tarea); DESPUÉS, no.
begin;
do $esquema230$
begin
  if to_regclass('public.inventory_review_task') is null or to_regprocedure('public.unif_on_cash_movement()') is null then
    raise exception '230_pruebas: falta la 040 o la 042';
  end if;
  if obj_description('public.unif_on_cash_movement()'::regprocedure, 'pg_proc') like '%230%' then
    raise exception '230_pruebas: la 230 ya está aplicada en esta base';
  end if;
end
$esquema230$;
create temp table _r230 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _v230 (k text primary key, v text) on commit drop;
create temp table _c230 on commit drop as
select '00000000-0000-4000-8230-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8230-0000000000d1'::uuid as caj;
insert into public.locations (id, name, is_active) values ('prueba-230', 'Local de prueba 230', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 230"}'::jsonb from _c230 c, unnest(array[c.owner_id, c.caj]) x;
update public.profiles p set role = 'owner'::public.user_role, is_active = true from _c230 c where p.id = c.owner_id;
update public.profiles p set role = 'cajero'::public.user_role, is_active = true from _c230 c where p.id = c.caj;
insert into public.suppliers (id, name) values ('00000000-0000-4000-8230-00000000005a', 'Proveedor de prueba 230');
insert into public.finance_accounts (id, name) values ('prueba-230-gasto', 'Cuenta de prueba 230') on conflict (id) do nothing;
select set_config('request.jwt.claims', json_build_object('sub', caj, 'role', 'authenticated')::text, true) from _c230;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.ok(c text, b boolean, d text default null) returns void language sql as
$$ insert into _r230 (caso, ok, detalle) values (c, coalesce(b, false), d) $$;
create function pg_temp.tareas() returns bigint language sql as $$ select count(*) from public.inventory_review_task $$;
create function pg_temp.huella_tareas() returns text language sql as
$$ select coalesce(md5(string_agg(t::text, '|' order by t.id)), 'vacía') from public.inventory_review_task t $$;
create function pg_temp.md5_fn() returns text language sql as
$$ select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = 'public.unif_on_cash_movement()'::regprocedure $$;
-- Confirmar un pago a proveedor con foto, como Caja → «➕ Agregar»: pago pendiente → foto enlazada → aprobado.
create function pg_temp.pagar_con_foto(monto numeric) returns uuid language plpgsql as $$
declare v_mov uuid; v_caj uuid := (select caj from _c230);
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id,
                                     supplier_id, classification, suggested_classification, suggested_confidence)
  values (v_caj, 'egreso_mercaderia', monto, 'pago de prueba 230', 'pendiente', 'prueba-230',
          '00000000-0000-4000-8230-00000000005a', 'mercaderia', 'mercaderia', 1)
  returning id into v_mov;
  insert into public.documents (image_path, linked_movement_id) values ('prueba-230/' || v_mov || '.jpg', v_mov);
  update public.cash_movements set status = 'aprobado' where id = v_mov;
  return v_mov;
end $$;
create function pg_temp.gasto_operativo(monto numeric) returns uuid language plpgsql as $$
declare v_mov uuid;
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id,
                                     classification, account_id)
  values ((select caj from _c230), 'egreso_operativo', monto, 'gasto de prueba 230', 'aprobado', 'prueba-230',
          'operativa', 'prueba-230-gasto')
  returning id into v_mov;
  return v_mov;
end $$;

-- ── 00 · control ANTES de la 230: el pago con foto SÍ crea su tarea (si no, la prueba no sabría verla) ──────────────
do $c00$
declare v0 bigint := pg_temp.tareas(); v_mov uuid;
begin
  v_mov := pg_temp.pagar_con_foto(1234);
  insert into _v230 values ('mov_viejo', v_mov::text);
  perform pg_temp.ok('00', pg_temp.tareas() = v0 + 1
    and exists (select 1 from public.inventory_review_task where cash_movement_id = v_mov and status = 'PENDIENTE'),
    'antes de la 230: ' || (pg_temp.tareas() - v0) || ' tarea(s) nueva(s)');
  v_mov := pg_temp.gasto_operativo(500);
  perform pg_temp.ok('01', (select count(*) from public.accounting_entries where source_id = v_mov and kind = 'gasto_operativo') = 1,
    'antes de la 230: asiento operativo');
  -- una tarea descartada (como las viejas): un update del pago no debe crear otra después de la 230
  v_mov := pg_temp.pagar_con_foto(777);
  update public.inventory_review_task set status = 'DESCARTADA', discarded_at = now(), discard_reason = 'prueba 230'
   where cash_movement_id = v_mov;
  insert into _v230 values ('mov_descartado', v_mov::text);
  insert into _v230 values ('huella_antes', pg_temp.huella_tareas()), ('n_antes', pg_temp.tareas()::text);
end
$c00$;

-- @@230@@

-- ── 10 · confirmar un pago con foto → 0 tareas nuevas ──────────────────────────────────────────────────────────────
do $c10$
declare v0 bigint := pg_temp.tareas(); v_mov uuid;
begin
  v_mov := pg_temp.pagar_con_foto(2500);
  perform pg_temp.ok('10', pg_temp.tareas() = v0, 'pago con foto: ' || (pg_temp.tareas() - v0) || ' tarea(s) nueva(s)');
  -- el pago queda idéntico a lo que confirmó el cajero (el trigger no lo cambia)
  perform pg_temp.ok('11', exists (select 1 from public.cash_movements m where m.id = v_mov and m.amount_crc = 2500
      and m.status = 'aprobado' and m.classification = 'mercaderia' and m.movement_type = 'egreso_mercaderia'
      and m.supplier_id = '00000000-0000-4000-8230-00000000005a' and m.location_id = 'prueba-230'),
    'el pago queda como lo confirmó el cajero');
  perform pg_temp.ok('12', exists (select 1 from public.documents d where d.linked_movement_id = v_mov), 'la foto queda enlazada');
end
$c10$;

-- ── 13 · pago de mercadería que entra ya aprobado (Bandeja, sin conexión) → 0 tareas ──────────────────────────────
do $c13$
declare v0 bigint := pg_temp.tareas();
begin
  insert into public.cash_movements (created_by, movement_type, amount_crc, description, status, location_id, classification)
  values ((select caj from _c230), 'egreso_mercaderia', 3100, 'pago de prueba 230 (b)', 'aprobado', 'prueba-230', 'mercaderia');
  perform pg_temp.ok('13', pg_temp.tareas() = v0, 'insert aprobado: ' || (pg_temp.tareas() - v0) || ' tarea(s) nueva(s)');
end
$c13$;

-- ── 14 · editar un pago viejo cuya tarea estaba descartada → no nace otra ─────────────────────────────────────────
do $c14$
declare v0 bigint := pg_temp.tareas(); v_mov uuid := (select v::uuid from _v230 where k = 'mov_descartado');
begin
  update public.cash_movements set description = 'pago de prueba 230 (editado)' where id = v_mov;
  perform pg_temp.ok('14', pg_temp.tareas() = v0, 'update de un pago viejo: ' || (pg_temp.tareas() - v0) || ' tarea(s) nueva(s)');
end
$c14$;

-- ── 15 · las tareas que ya existían no cambian (ni se borran ni se tocan) ──────────────────────────────────────────
do $c15$
begin
  perform pg_temp.ok('15', pg_temp.huella_tareas() = (select v from _v230 where k = 'huella_antes')
    and pg_temp.tareas()::text = (select v from _v230 where k = 'n_antes'), 'huella de las tareas antes = después');
end
$c15$;

-- ── 20 · la rama (a) sigue: gasto operativo aprobado → un asiento, una sola vez ────────────────────────────────────
do $c20$
declare v_mov uuid;
begin
  v_mov := pg_temp.gasto_operativo(800);
  update public.cash_movements set description = 'gasto de prueba 230 (editado)' where id = v_mov;  -- idempotente
  perform pg_temp.ok('20', (select count(*) from public.accounting_entries
                             where source_type = 'cash_movement' and source_id = v_mov and kind = 'gasto_operativo'
                               and account_id = 'prueba-230-gasto' and amount_crc = 800 and status = 'posted') = 1,
    'asiento operativo después de la 230');
end
$c20$;

-- ── 30 · catálogo: trigger igual, función con el md5 de la 230 ────────────────────────────────────────────────────
do $c30$
begin
  perform pg_temp.ok('30', exists (select 1 from pg_trigger t where t.tgrelid = 'public.cash_movements'::regclass
      and t.tgname = 'cash_movements_unif' and t.tgfoid = 'public.unif_on_cash_movement()'::regprocedure and t.tgenabled = 'O'
      and t.tgtype = 21 /* after insert or update, por fila */),
    'trigger cash_movements_unif intacto (after insert or update, por fila)');
  perform pg_temp.ok('31', pg_temp.md5_fn() = 'ec591690dede949e3dbbafff1d70c3be', 'md5 del cuerpo de la 230: ' || pg_temp.md5_fn());
  perform pg_temp.ok('32', not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname not in ('pg_catalog', 'information_schema')
        and p.prosrc ~* 'insert\s+into\s+("?public"?\s*\.\s*)?"?inventory_review_task"?'),
    'ninguna función de la base inserta en inventory_review_task');
  perform pg_temp.ok('33', (select prosecdef and proconfig @> array['search_path=public'] from pg_proc
                             where oid = 'public.unif_on_cash_movement()'::regprocedure), 'security definer y search_path fijo');
end
$c30$;

-- ── 40 · vuelta atrás: restaura el cuerpo de la 042 y el pago con foto vuelve a crear su tarea ─────────────────────
do $c40$
declare v0 bigint; v_mov uuid; v_n0 int := (select coalesce(max(n), 0) from _r230); v_guardado json;
begin
  -- todo corre en una subtransacción que se descarta con 'fin40' (vuelve a quedar la 230); los resultados se copian antes
  begin
    execute $rb$-- @@rollback@@
$rb$;
    perform pg_temp.ok('40', pg_temp.md5_fn() = 'aa5c998da6148355c6a5b2db66fe1711', 'después de la vuelta atrás, md5 = 042: ' || pg_temp.md5_fn());
    v0 := pg_temp.tareas();
    v_mov := pg_temp.pagar_con_foto(4100);
    perform pg_temp.ok('41', pg_temp.tareas() = v0 + 1, 'con la vuelta atrás el pago con foto crea ' || (pg_temp.tareas() - v0) || ' tarea');
    -- 42 · la guarda frena si hay otra fuente: se agrega una función que inserta y se corre la 230 de nuevo
    execute 'create function public._prueba230_otra() returns void language sql as $f$ insert into public.inventory_review_task (status) values (''PENDIENTE'') $f$';
    begin
      execute $mg$-- @@230texto@@
$mg$;
      raise exception 'corrio230';   -- deshace lo que haya hecho la 230 (la subtransacción se descarta)
    exception when others then
      perform pg_temp.ok('42', sqlerrm like '230: hay otra fuente%',
        case when sqlerrm = 'corrio230' then 'la 230 corrió con otra fuente presente' else sqlerrm end);
    end;
    execute 'drop function public._prueba230_otra()';
    -- 45 · la guarda frena si el trigger no está vivo (deshabilitado): se corre la 230 con el trigger apagado
    execute 'alter table public.cash_movements disable trigger cash_movements_unif';
    begin
      execute $mg4$-- @@230texto@@
$mg4$;
      raise exception 'corrio230';
    exception when others then
      perform pg_temp.ok('45', sqlerrm like '230: el trigger cash_movements_unif no está%',
        case when sqlerrm = 'corrio230' then 'la 230 corrió con el trigger apagado' else sqlerrm end);
    end;
    execute 'alter table public.cash_movements enable trigger cash_movements_unif';
    -- 46 · la vuelta atrás frena si la función no es la de la 230 (acá es la 042 restaurada)
    begin
      execute $rb2$-- @@rollback@@
$rb2$;
      raise exception 'corrio230';
    exception when others then
      perform pg_temp.ok('46', sqlerrm like '230_rollback: unif_on_cash_movement no es la de la 230%',
        case when sqlerrm = 'corrio230' then 'la vuelta atrás corrió sobre otra función' else sqlerrm end);
    end;
    -- 43 · la 230 corre limpia sobre la 042 restaurada (es la que se aplica en prod)
    execute $mg2$-- @@230texto@@
$mg2$;
    perform pg_temp.ok('43', pg_temp.md5_fn() = 'ec591690dede949e3dbbafff1d70c3be', 'la 230 sobre la 042 restaurada');
    select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) into v_guardado
      from _r230 where n > v_n0;
    raise exception 'fin40';
  exception when others then
    if sqlerrm <> 'fin40' then v_guardado := null; perform pg_temp.ok('40', false, 'error en la vuelta atrás: ' || sqlerrm); end if;
  end;
  insert into _r230 (caso, ok, detalle)
  select x ->> 'caso', (x ->> 'ok')::boolean, x ->> 'detalle' from json_array_elements(coalesce(v_guardado, '[]')) x;
end
$c40$;

-- ── 44 · la 230 dos veces → se para (el md5 ya no es el de la 042) ────────────────────────────────────────────────
do $c44$
begin
  begin
    execute $mg3$-- @@230texto@@
$mg3$;
    raise exception 'corrio230';
  exception when others then
    perform pg_temp.ok('44', sqlerrm like '230: public.unif_on_cash_movement no es la de la 042%',
      case when sqlerrm = 'corrio230' then 'la 230 corrió dos veces' else sqlerrm end);
  end;
end
$c44$;

-- @@cola@@
select caso, ok, detalle from _r230 order by n;
select 'RESULTADO ' || case when bool_and(ok) and count(*) = 20 then 'PASA' else 'FALLA' end
       || ' casos=' || count(*) || ' fallan=' || coalesce(string_agg(caso, ',' order by n) filter (where ok is not true), '-') from _r230;
rollback;
