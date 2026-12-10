-- Vuelta atrás de la 245 (Proveedores PR 1: identidad). Devuelve `_suppliers_guarda_pago` (215) y `_suppliers_cedula`
-- (231) letra por letra (se comprueba por md5), la política `suppliers_op_update` de la 215, y borra lo nuevo: vista del
-- aviso, `proveedor_alta`, `proveedor_buscar`, la derivación a proveedor_compras_config, la caché de Hacienda y las
-- columnas de identidad de `suppliers`.
-- Lo que NO deshace (a propósito): las filas de la bitácora 215 (inmutable: quedan como historia), los proveedores dados
-- de alta con `proveedor_alta` (siguen siendo proveedores, sin las columnas nuevas) y las filas `emite_fe = false` que la
-- derivación dejó en proveedor_compras_config (siguen diciendo lo mismo: «no emite FE» en ese local).
-- Se para si hay proveedores marcados «no emite FE» (perderían la marca y el motivo) salvo que quien ejecuta lo decida con
-- `set local satori.rollback_245 = 'forzar';` antes (lo anota en el PASE).
-- Regla 10: si la 245 ya está en el ledger de prod, su .sql se queda en main y la vuelta atrás va como migración nueva con
-- este cuerpo. Conviene revertir en el mismo momento el código de la app que llame a proveedor_alta / proveedor_buscar.
begin;

do $g$
begin
  if to_regprocedure('public.proveedor_alta(text,text,text,text,text,text,text,text,text,text,text,text,text,text,uuid)') is null then
    raise exception '245 rollback: la 245 no está aplicada: no se toca nada';
  end if;
  if exists (select 1 from public.suppliers s where s.emite_fe = 'no')
     and coalesce(current_setting('satori.rollback_245', true), '') <> 'forzar' then
    raise exception '245 rollback: hay proveedores «no emite FE»; perderían la marca. Decidilo y corré con satori.rollback_245 = forzar';
  end if;
end $g$;

-- ── 1. Lo nuevo, en orden inverso ────────────────────────────────────────────────────────────────────────────
drop view public.proveedores_aviso_cuenta_pago;
drop function public.proveedor_alta(text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid);
drop function public.proveedor_buscar(text, integer);
drop trigger trg_suppliers_sin_fe_config on public.suppliers;
drop function public._suppliers_sin_fe_config();

-- ── 2. Política de UPDATE de la 215, tal cual ────────────────────────────────────────────────────────────────
alter policy suppliers_op_update on public.suppliers
  using (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]))
  with check (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role]));

-- ── 3. Funciones de la 215 y la 231, tal cual ────────────────────────────────────────────────────────────────
create or replace function public._suppliers_guarda_pago()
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

create or replace function public._suppliers_cedula()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol  text := public._proveedor_rol();
  v_int  boolean := coalesce(current_setting('satori.proveedor_231', true), '') = 'si';
begin
  new.cedula := public._cedula_norm(new.cedula);
  new.razon_social := nullif(btrim(coalesce(new.razon_social, '')), '');
  if tg_op = 'INSERT' then
    if (new.cedula is not null or new.cedula_tipo is not null or new.razon_social is not null)
       and not v_int and v_rol not in ('owner', 'sistema') then
      raise exception 'SOLO_DUENO: la cédula de un proveedor la carga el dueño' using errcode = '42501';
    end if;
    if new.cedula is null then new.cedula_origen := null;
    elsif new.cedula_origen is null then new.cedula_origen := 'manual';
    end if;
    if new.cedula is not null then
      insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
      values (new.id, new.name, 'alta', 'cedula', null, new.cedula, auth.uid(), v_rol);
    end if;
    return new;
  end if;
  if (new.cedula, new.cedula_tipo, new.razon_social, new.cedula_origen)
     is not distinct from (old.cedula, old.cedula_tipo, old.razon_social, old.cedula_origen) then
    return new;
  end if;
  if not v_int and v_rol not in ('owner', 'sistema') then
    raise exception 'SOLO_DUENO: solo el dueño puede cambiar la cédula del proveedor' using errcode = '42501';
  end if;
  if new.cedula is null then
    new.cedula_origen := null;
  elsif new.cedula is distinct from old.cedula and (new.cedula_origen is not distinct from old.cedula_origen) then
    new.cedula_origen := 'manual';
  end if;
  if new.cedula is distinct from old.cedula then
    insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
    values (new.id, new.name, 'cambio', 'cedula', old.cedula, new.cedula, auth.uid(), v_rol);
  end if;
  return new;
end
$$;
comment on function public._suppliers_cedula() is null;

-- ── 4. Caché y columnas ──────────────────────────────────────────────────────────────────────────────────────
drop table public.hacienda_contribuyentes;
alter table public.suppliers
  drop constraint suppliers_fusionado_chk,
  drop constraint suppliers_razon_social_origen_chk,
  drop constraint suppliers_sin_fe_confirmado_chk,
  drop constraint suppliers_sin_fe_chk,
  drop constraint suppliers_emite_fe_cedula_chk,
  drop constraint suppliers_emite_fe_chk,
  drop column fusionado_en,
  drop column razon_social_origen,
  drop column sin_fe_confirmado_en,
  drop column sin_fe_confirmado_por,
  drop column sin_fe_por,
  drop column sin_fe_motivo,
  drop column emite_fe;

-- ── 5. Comprobación: todo volvió ─────────────────────────────────────────────────────────────────────────────
do $v$
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public._suppliers_guarda_pago()'::regprocedure)
       is distinct from '91acdec3cec3d0e3510db281ac3f641f' then
    raise exception '245 rollback: _suppliers_guarda_pago no volvió a la de la 215';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public._suppliers_cedula()'::regprocedure)
       is distinct from 'f7741d429c703c04a63e969c6f5abc03' then
    raise exception '245 rollback: _suppliers_cedula no volvió a la de la 231';
  end if;
  if (select md5(cmd || '|' || roles::text || '|' || qual || '|' || with_check) from pg_policies
       where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_update')
       is distinct from 'b16656e61038e89a713ef919cd4bce40' then
    raise exception '245 rollback: suppliers_op_update no volvió a la de la 215';
  end if;
  if (select coalesce(string_agg(t.tgname, ',' order by t.tgname), '') from pg_trigger t
       where t.tgrelid = 'public.suppliers'::regclass and not t.tgisinternal)
       <> 'trg_suppliers_cedula,trg_suppliers_guarda_pago,trg_suppliers_updated_at,trg_suppliers_vinculo_derivado' then
    raise exception '245 rollback: los triggers de suppliers no son los de la 231';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'suppliers'
              and column_name in ('emite_fe', 'razon_social_origen', 'fusionado_en'))
     or to_regclass('public.hacienda_contribuyentes') is not null then
    raise exception '245 rollback: quedó algo de la 245';
  end if;
end $v$;

commit;
