-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 215 — datos de pago de proveedores: solo el dueño los cambia, y todo cambio queda en bitácora (AUD-277). ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-215).
--
-- ── QUÉ CIERRA (hallazgo 277, Grok, ALTO; confirmado en PROD en solo lectura el 2-dic) ───────────────
-- `public.suppliers` tenía UNA política de escritura, `suppliers_op_write` (ALL, authenticated, owner/manager/cajero), y
-- ninguna bitácora. Un cajero o un manager podía cambiar la cuenta IBAN, el correo o el WhatsApp a donde va el
-- comprobante de pago (Edge `pago-notificar`), desactivar o borrar un proveedor, y no quedaba rastro.
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────────
--   1. `public.suppliers_bitacora` (solo inserción): quién (uid), rol, cuándo, acción, columna, valor anterior y nuevo.
--      La cuenta IBAN se guarda ENMASCARADA (solo los últimos 4). Lectura: owner y contador. Nadie la edita ni la borra
--      (sin políticas de escritura, sin grants, y un trigger que frena UPDATE/DELETE incluso para postgres).
--   2. `public._suppliers_guarda_pago()` (BEFORE INSERT/UPDATE/DELETE, por fila), compara columna por columna:
--      · columnas de PAGO: cuenta_iban, metodo_pago, moneda, ciclo_pago, email, whatsapp, notificar_pago, is_active.
--        UPDATE de cualquiera de ellas → solo `owner` (o «sistema»: sin usuario en el JWT, p. ej. postgres o
--        service_role). Si no, 42501 «SOLO_DUENO: …» y no cambia nada.
--      · INSERT por cajero o manager (D1 = B, recomendada): puede elegir moneda, ciclo y método (el alta de Caja
--        —CashTurno— los manda), pero la cuenta IBAN, el correo y el WhatsApp van vacíos, notificar_pago = 'no' y el
--        proveedor nace activo. Los completa el dueño después.
--      · DELETE → solo owner (o sistema).
--      · Anota en la bitácora cada columna de pago, `name` y `aliases` que cambian, también cuando la cambia el dueño; en el alta,
--        cada columna de pago con valor; en el borrado, una fila con el nombre.
--      Comparación: en texto, '' y null valen lo mismo y se ignoran los espacios de los extremos (la app manda '' o null
--      según la pantalla: no tiene que frenar una edición que no cambió nada).
--   3. Políticas: `suppliers_op_write` (ALL) se parte en `suppliers_op_insert` y `suppliers_op_update` (owner, manager,
--      cajero; mismo texto) y `suppliers_owner_delete` (solo owner). Las políticas no son por columna: la regla por
--      columna la pone el trigger.
--
-- ── ROL ────────────────────────────────────────────────────────────────────────────────────────────
-- Con usuario en el JWT: `get_my_role()` (perfil activo; sin perfil → 'sin_rol'). Sin usuario: si el JWT dice anon o
-- authenticated → 'sin_rol' (frena); si no (postgres, service_role, cron) → 'sistema' (pasa y queda anotado).
--
-- ── REEMPLAZA (R13) ───────────────────────────────────────────────────────────────────────────────
-- Solo la política `suppliers_op_write`. Guarda: md5 de cmd|roles|qual|with_check leído en PROD en solo lectura el 2-dic
-- (ledger 212) = 34ced79d78f93b7b4c4bb399541396cf. Si no coincide, se para sin tocar nada. También para si ya existe la
-- bitácora o algún trigger de usuario en suppliers que no sea el de updated_at (handle_updated_at).
--
-- ── LO QUE NO TOCA ────────────────────────────────────────────────────────────────────────────────
-- Ni plata ni sagrados: cash_movements, pagos, cierres, propinas. Las políticas de LECTURA de suppliers quedan como
-- están. `proveedor_agregar_alias` (153, INVOKER) sigue andando: `aliases` no es columna de pago.
--
-- Pruebas: scripts/sql/215_pruebas.py (JWT de cajero, manager, contador y owner; transacción con ROLLBACK; mutaciones).
-- Vuelta atrás: scripts/sql/215_rollback.sql (devuelve `suppliers_op_write` letra por letra).

begin;

-- ── 0. Guarda (R13) ──────────────────────────────────────────────────────────────────────────────────
do $$
declare v_md5 text;
begin
  select md5(cmd || '|' || roles::text || '|' || qual || '|' || with_check) into v_md5
    from pg_policies where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_write';
  if v_md5 is distinct from '34ced79d78f93b7b4c4bb399541396cf' then
    raise exception '215: suppliers_op_write no es la de la 012 vigente en prod (md5 %): se para sin tocar nada', coalesce(v_md5, 'sin política');
  end if;
  if to_regclass('public.suppliers_bitacora') is not null then
    raise exception '215: public.suppliers_bitacora ya existe: se para sin tocar nada';
  end if;
  if exists (select 1 from pg_trigger t where t.tgrelid = 'public.suppliers'::regclass and not t.tgisinternal
                and t.tgfoid <> 'public.handle_updated_at()'::regprocedure) then
    raise exception '215: suppliers tiene un trigger de usuario que no es el de updated_at: se para sin tocar nada';
  end if;
  if (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'suppliers'
         and column_name in ('cuenta_iban', 'metodo_pago', 'moneda', 'ciclo_pago', 'email', 'whatsapp', 'notificar_pago', 'is_active')) <> 8 then
    raise exception '215: a suppliers le falta alguna columna de pago: se para sin tocar nada';
  end if;
end
$$;

-- ── 1. Bitácora ──────────────────────────────────────────────────────────────────────────────────────
create table public.suppliers_bitacora (
  id          bigint generated always as identity primary key,
  supplier_id uuid not null,                 -- sin FK: el rastro queda aunque se borre el proveedor
  proveedor   text,                          -- nombre al momento del cambio
  accion      text not null check (accion in ('alta', 'cambio', 'baja')),
  columna     text not null,
  antes       text,                          -- cuenta_iban: enmascarada (••••1234)
  despues     text,
  por         uuid,                          -- auth.uid(); null = sistema
  rol         text not null,
  en          timestamptz not null default now()
);
comment on table public.suppliers_bitacora is
  'Rastro de los datos de pago de proveedores (solo inserción; IBAN enmascarado). Lo escribe _suppliers_guarda_pago. Lee owner y contador. Mig 215.';
create index suppliers_bitacora_supplier_en on public.suppliers_bitacora (supplier_id, en desc);

alter table public.suppliers_bitacora enable row level security;
revoke all on table public.suppliers_bitacora from public, anon, authenticated;
grant select on table public.suppliers_bitacora to authenticated;
create policy suppliers_bitacora_lee on public.suppliers_bitacora for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador'));

create function public._suppliers_bitacora_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'BITACORA_INMUTABLE: la bitácora de proveedores no se edita ni se borra' using errcode = '42501';
end
$$;
create trigger trg_suppliers_bitacora_inmutable before update or delete on public.suppliers_bitacora
  for each row execute function public._suppliers_bitacora_inmutable();
create trigger trg_suppliers_bitacora_sin_truncate before truncate on public.suppliers_bitacora
  for each statement execute function public._suppliers_bitacora_inmutable();

-- ── 2. Guarda por columna + anotación ────────────────────────────────────────────────────────────────
create function public._iban_enmascarado(p text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select case when nullif(btrim(coalesce(p, '')), '') is null then null
              when length(regexp_replace(p, '\s', '', 'g')) <= 4 then '••••'
              else '••••' || right(regexp_replace(p, '\s', '', 'g'), 4) end
$$;

create function public._suppliers_guarda_pago()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid   uuid := auth.uid();
  v_claim text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                           nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role');
  v_rol   text;
  v_old   jsonb;
  v_new   jsonb;
  c       text;
  a       text;
  b       text;
  v_cols  text[] := array['cuenta_iban', 'metodo_pago', 'moneda', 'ciclo_pago', 'email', 'whatsapp', 'notificar_pago', 'is_active'];
  v_camb  text[] := '{}';
begin
  if v_uid is not null then
    v_rol := coalesce(public.get_my_role()::text, 'sin_rol');
  elsif v_claim in ('anon', 'authenticated') then
    v_rol := 'sin_rol';
  else
    v_rol := 'sistema';
  end if;

  if tg_op = 'DELETE' then
    if v_rol not in ('owner', 'sistema') then
      raise exception 'SOLO_DUENO: solo el dueño puede borrar un proveedor' using errcode = '42501';
    end if;
    insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
    values (old.id, old.name, 'baja', 'proveedor', old.name, null, v_uid, v_rol);
    return old;
  end if;

  v_new := to_jsonb(new);
  v_old := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;

  foreach c in array v_cols loop
    a := nullif(btrim(coalesce(v_old ->> c, '')), '');
    b := nullif(btrim(coalesce(v_new ->> c, '')), '');
    if tg_op = 'UPDATE' and a is distinct from b then
      v_camb := v_camb || c;
    end if;
  end loop;

  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'sistema') then
    raise exception 'SOLO_DUENO: solo el dueño puede cambiar los datos de pago del proveedor (%)', array_to_string(v_camb, ', ')
      using errcode = '42501';
  end if;

  -- Alta por cajero o manager (D1 = B): sin cuenta, correo ni WhatsApp; sin aviso por correo; activo.
  if tg_op = 'INSERT' and v_rol not in ('owner', 'sistema')
     and (nullif(btrim(coalesce(new.cuenta_iban, '')), '') is not null
          or nullif(btrim(coalesce(new.email, '')), '') is not null
          or nullif(btrim(coalesce(new.whatsapp, '')), '') is not null
          or coalesce(new.notificar_pago, 'no') <> 'no'
          or new.is_active is not true) then
    raise exception 'SOLO_DUENO: la cuenta, el correo, el WhatsApp y el aviso de pago de un proveedor nuevo los carga el dueño'
      using errcode = '42501';
  end if;

  -- Anotación: cada columna de pago, el nombre y los alias que cambian; en el alta, las que traen valor. Nombre y alias
  -- siguen editables por cajero y manager, pero con rastro: renombrar o agregar un alias puede desviar facturas o pagos
  -- a otro proveedor (ronda 2).
  foreach c in array v_cols || array['name', 'aliases'] loop
    a := nullif(btrim(coalesce(v_old ->> c, '')), '');
    b := nullif(btrim(coalesce(v_new ->> c, '')), '');
    if a is distinct from b and (tg_op = 'UPDATE' or b is not null) then
      if c = 'cuenta_iban' then
        a := public._iban_enmascarado(a);
        b := public._iban_enmascarado(b);
      end if;
      insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
      values (new.id, new.name, case when tg_op = 'INSERT' then 'alta' else 'cambio' end, c, a, b, v_uid, v_rol);
    end if;
  end loop;

  return new;
end
$$;
comment on function public._suppliers_guarda_pago() is
  'AUD-277: datos de pago e is_active de suppliers solo los cambia el owner (o sistema); alta de cajero/manager sin cuenta, correo ni WhatsApp; borrar solo owner; anota en suppliers_bitacora. Mig 215.';

revoke all on function public._suppliers_guarda_pago() from public, anon, authenticated;
revoke all on function public._suppliers_bitacora_inmutable() from public, anon, authenticated;
revoke all on function public._iban_enmascarado(text) from public, anon;
grant execute on function public._iban_enmascarado(text) to authenticated;

create trigger trg_suppliers_guarda_pago before insert or update or delete on public.suppliers
  for each row execute function public._suppliers_guarda_pago();

-- ── 3. Políticas de escritura ────────────────────────────────────────────────────────────────────────
drop policy suppliers_op_write on public.suppliers;
create policy suppliers_op_insert on public.suppliers for insert to authenticated
  with check (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]));
create policy suppliers_op_update on public.suppliers for update to authenticated
  using (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]))
  with check (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]));
create policy suppliers_owner_delete on public.suppliers for delete to authenticated
  using (get_my_role() = 'owner'::user_role);

-- ── 4. Verificación (si algo no quedó como se espera, aborta toda la migración) ─────────────────────
do $$
begin
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_write') then
    raise exception '215: suppliers_op_write sigue';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'suppliers' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) <> 3 then
    raise exception '215: suppliers tiene que quedar con 3 políticas de escritura (insert, update, delete)';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid = 'public.suppliers'::regclass and tgname = 'trg_suppliers_guarda_pago' and tgenabled = 'O') then
    raise exception '215: falta el trigger trg_suppliers_guarda_pago';
  end if;
  if not (select prosecdef from pg_proc where oid = 'public._suppliers_guarda_pago()'::regprocedure) then
    raise exception '215: _suppliers_guarda_pago tiene que ser SECURITY DEFINER (escribe la bitácora)';
  end if;
  if has_table_privilege('authenticated', 'public.suppliers_bitacora', 'INSERT')
     or has_table_privilege('authenticated', 'public.suppliers_bitacora', 'UPDATE')
     or has_table_privilege('authenticated', 'public.suppliers_bitacora', 'DELETE')
     or has_table_privilege('anon', 'public.suppliers_bitacora', 'SELECT') then
    raise exception '215: la bitácora quedó escribible por authenticated o legible por anon';
  end if;
  if public._iban_enmascarado('CR00 0000 0000 0000 0000 1234') <> '••••1234' then
    raise exception '215: el enmascarado del IBAN no da los últimos 4';
  end if;
end
$$;

commit;
