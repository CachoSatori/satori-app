-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 245 · Proveedores PR 1: identidad del proveedor (SPEC-modulo-proveedores §6.2 a–c, sin pantallas) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA (PASE-245). Vía: merge → Branching.
--
-- Problema (spec §1.6): el proveedor nace con un nombre suelto, en el apuro de pagar, y la identidad fiscal se deja para
-- «después». Hay cuatro altas en la app y ninguna pide cédula (la 231 se lo prohíbe a cajero y manager).
--
-- Qué hace:
--   1. `suppliers` + `emite_fe` (si · no · sin_definir; `si` exige cédula), `sin_fe_motivo`, `sin_fe_por`,
--      `sin_fe_confirmado_por`, `sin_fe_confirmado_en` (solo con `no`; sin confirmar = «por confirmar» del dueño, D-1),
--      `razon_social_origen` (fe · hacienda · manual) y `fusionado_en` (lo usa el PR 7). Relleno: `si` los que tienen
--      cédula, `sin_definir` el resto; `razon_social_origen = 'fe'` donde ya hay razón social (la 231 la sacó de la FE).
--      El relleno no toca nombre, cédula, estado ni `updated_at`, ni deja filas en la bitácora.
--   2. `hacienda_contribuyentes`: caché de la API pública de Hacienda por cédula (solo la tabla; la Edge que la escribe es
--      el PR 2). Escribe solo service_role; leen owner y contador; al resto le llega el nombre por `proveedor_buscar`.
--   3. `proveedor_buscar(texto, limite)`: proveedores (activos e inactivos), emisores de FE recibidas y caché que calzan
--      por cédula, nombre, alias o razón social, con el conteo de facturas (nunca montos). Owner, contador, manager,
--      cajero. NUNCA devuelve la cédula de un receptor (`fe_receptores`: nuestra sociedad).
--   4. `proveedor_alta(...)`: el único camino de alta nuevo. Exige identidad (cédula con `si`, o `no` con motivo). Con una
--      cédula que ya tiene un proveedor activo DEVUELVE ese (no crea otro; un proveedor unido lleva al que quedó); si el
--      que la tiene está DESACTIVADO (no unido), no crea otro ni lo reactiva: «ya_existe_desactivado» (reactiva el dueño). Con
--      `p_documento_id` (la foto), si la foto tiene una FE enlazada (`documents.clave_fe`) y su emisor no es la cédula
--      que llegó, MANDA LA FE. La cédula de un receptor se rechaza. Cajero y manager ponen la cédula SOLO al crear; los
--      datos de pago (IBAN, correo, WhatsApp, aviso) solo owner y contador. `no` de cajero o manager queda por confirmar.
--   5. D-3 (dueño, 10-dic): el contador puede lo mismo que el dueño sobre el proveedor, menos borrar: datos de pago,
--      activo, cédula y razón social. Se reemplazan `_suppliers_guarda_pago` (215) y `_suppliers_cedula` (231) con el
--      mismo cuerpo + contador, y la política `suppliers_op_update` suma al contador. Todo sigue a la bitácora 215.
--   6. Aviso contra fraude por cambio de cuenta: vista `proveedores_aviso_cuenta_pago` = filas de la bitácora (inmutable)
--      donde alguien que NO es el dueño puso o cambió la cuenta IBAN. La lee el dueño (y el contador, por la RLS de la
--      bitácora). La pantalla viene después.
--   7. `emite_fe = 'no'` confirmado deriva `proveedor_compras_config.emite_fe = false` en cada local activo (donde no
--      había decisión), para que el cruce (207) y la cuenta corriente (235) lo vean sin tocar esas funciones.
--
-- Reemplaza (R13), con guarda md5 leída en PROD en solo lectura el 10-dic (ledger 243) e igual en staging:
--   `_suppliers_guarda_pago()` 91acdec3cec3d0e3510db281ac3f641f · `_suppliers_cedula()` f7741d429c703c04a63e969c6f5abc03 ·
--   política `suppliers_op_update` (cmd|roles|qual|with_check) b16656e61038e89a713ef919cd4bce40.
--   Si no coinciden, o algo de la 245 ya existe, se para sin tocar nada.
-- No toca: cash_movements (I5), pagos, cierres, sagrados, `_suppliers_vinculo_derivado`, `_fe_emisor_proveedor_a_supplier`,
--   `proveedor_alta_desde_fe`, `proveedores_duplicados`, funciones 207–243. Las altas de hoy desde la app siguen andando
--   (nacen `sin_definir`); la guarda que las rechaza es el PR 4.
-- Vuelta atrás: scripts/sql/245_rollback.sql. Pruebas: scripts/sql/245_pruebas.py (batería por rol, mutaciones, P2).

begin;

-- ── 0. Guarda (R13) ──────────────────────────────────────────────────────────────────────────────────────────
do $guarda245$
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public._suppliers_guarda_pago()'::regprocedure)
       is distinct from '91acdec3cec3d0e3510db281ac3f641f' then
    raise exception '245: public._suppliers_guarda_pago no es la de la 215 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public._suppliers_cedula()'::regprocedure)
       is distinct from 'f7741d429c703c04a63e969c6f5abc03' then
    raise exception '245: public._suppliers_cedula no es la de la 231 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(cmd || '|' || roles::text || '|' || qual || '|' || with_check) from pg_policies
       where schemaname = 'public' and tablename = 'suppliers' and policyname = 'suppliers_op_update')
       is distinct from 'b16656e61038e89a713ef919cd4bce40' then
    raise exception '245: la política suppliers_op_update no es la de la 215 (md5 distinto): se para sin tocar nada';
  end if;
  if (select coalesce(string_agg(t.tgname, ',' order by t.tgname), '') from pg_trigger t
       where t.tgrelid = 'public.suppliers'::regclass and not t.tgisinternal)
       <> 'trg_suppliers_cedula,trg_suppliers_guarda_pago,trg_suppliers_updated_at,trg_suppliers_vinculo_derivado' then
    raise exception '245: los triggers de suppliers no son los de la 231: se para sin tocar nada';
  end if;
  if to_regprocedure('public._proveedor_rol()') is null or to_regprocedure('public._cedula_norm(text)') is null
     or to_regprocedure('public._proveedor_norm(text)') is null or to_regclass('public.fe_receptores') is null
     or to_regclass('public.proveedor_compras_config') is null or to_regclass('public.documents') is null then
    raise exception '245: faltan piezas de 199/207/231: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'suppliers'
              and column_name in ('emite_fe', 'sin_fe_motivo', 'sin_fe_por', 'sin_fe_confirmado_por', 'sin_fe_confirmado_en',
                                  'razon_social_origen', 'fusionado_en'))
     or to_regclass('public.hacienda_contribuyentes') is not null
     or to_regclass('public.proveedores_aviso_cuenta_pago') is not null
     or to_regprocedure('public.proveedor_buscar(text,integer)') is not null
     or exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'proveedor_alta') then
    raise exception '245: algo de la 245 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
end
$guarda245$;

-- ── 1. Columnas de identidad y relleno ───────────────────────────────────────────────────────────────────────
alter table public.suppliers
  add column emite_fe              text not null default 'sin_definir',
  add column sin_fe_motivo         text,
  add column sin_fe_por            uuid,
  add column sin_fe_confirmado_por uuid,
  add column sin_fe_confirmado_en  timestamptz,
  add column razon_social_origen   text,
  add column fusionado_en          uuid references public.suppliers (id);

-- El relleno no es un cambio del proveedor: sin tocar updated_at (como la 231). Los triggers de la 215 y la 231 no
-- anotan nada (emite_fe y razon_social_origen no son columnas que miren).
alter table public.suppliers disable trigger trg_suppliers_updated_at;
update public.suppliers s set emite_fe = 'si' where s.cedula is not null;
update public.suppliers s set razon_social_origen = 'fe' where s.razon_social is not null;
alter table public.suppliers enable trigger trg_suppliers_updated_at;

alter table public.suppliers
  add constraint suppliers_emite_fe_chk check (emite_fe in ('si', 'no', 'sin_definir')),
  add constraint suppliers_emite_fe_cedula_chk check (emite_fe <> 'si' or cedula is not null),
  add constraint suppliers_sin_fe_chk check (
    case when emite_fe = 'no'
         then sin_fe_motivo is not null and length(btrim(sin_fe_motivo)) between 3 and 500
         else sin_fe_motivo is null and sin_fe_por is null and sin_fe_confirmado_por is null and sin_fe_confirmado_en is null end),
  add constraint suppliers_sin_fe_confirmado_chk check ((sin_fe_confirmado_por is null) = (sin_fe_confirmado_en is null)),
  add constraint suppliers_razon_social_origen_chk check (
    razon_social_origen is null or (razon_social_origen in ('fe', 'hacienda', 'manual') and razon_social is not null)),
  add constraint suppliers_fusionado_chk check (fusionado_en is null or (fusionado_en <> id and not is_active));

comment on column public.suppliers.emite_fe is
  'Mig 245. si (exige cédula) · no (con motivo; sin confirmar = por confirmar del dueño) · sin_definir (proveedores viejos sin cédula). Un alta por proveedor_alta nunca nace sin_definir.';
comment on column public.suppliers.razon_social_origen is 'Mig 245. De dónde salió la razón social: fe · hacienda · manual.';
comment on column public.suppliers.fusionado_en is 'Mig 245. Proveedor que quedó al unir (lo escribe el PR 7). Solo en un proveedor inactivo.';

-- ── 2. Caché de Hacienda (solo la tabla; la Edge del PR 2 la escribe con service_role) ───────────────────────
create table public.hacienda_contribuyentes (
  cedula              text        primary key check (cedula ~ '^[0-9]{9,12}$'),
  resultado           text        not null check (resultado in ('ok', 'no_existe')),
  nombre              text        check (nombre is null or length(nombre) <= 300),
  tipo_identificacion text        check (tipo_identificacion is null or tipo_identificacion ~ '^[0-9]{2}$'),
  regimen             text        check (regimen is null or length(regimen) <= 200),
  situacion           text        check (situacion is null or length(situacion) <= 200),
  actividades         jsonb,
  consultado_en       timestamptz not null default now(),
  constraint hacienda_contribuyentes_ok_chk check (resultado <> 'ok' or nullif(btrim(nombre), '') is not null)
);
comment on table public.hacienda_contribuyentes is
  'Mig 245. Caché de la consulta de contribuyentes de Hacienda (/fe/ae) por cédula. Vence: ok a los 30 días, no_existe a las 24 h (lo decide la Edge del PR 2). Escribe solo service_role; leen owner y contador; el resto recibe solo el nombre y el tipo por proveedor_buscar.';
alter table public.hacienda_contribuyentes enable row level security;
revoke all on table public.hacienda_contribuyentes from public, anon, authenticated;
grant select on table public.hacienda_contribuyentes to authenticated;
create policy hacienda_contribuyentes_leer on public.hacienda_contribuyentes for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador'));

-- ── 3. Datos de pago: owner y contador (D-3), todo a bitácora ────────────────────────────────────────────────
-- Mismo cuerpo que la 215; cambia solo quién pasa: ('owner', 'sistema') → ('owner', 'contador', 'sistema') en el UPDATE de
-- las columnas de pago y en el alta. DELETE sigue solo owner (o sistema).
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

  if tg_op = 'UPDATE' and cardinality(v_camb) > 0 and v_rol not in ('owner', 'contador', 'sistema') then
    raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar los datos de pago del proveedor (%)', array_to_string(v_camb, ', ')
      using errcode = '42501';
  end if;

  -- Alta por cajero o manager (D1 = B de la 215): sin cuenta, correo ni WhatsApp; sin aviso por correo; activo.
  if tg_op = 'INSERT' and v_rol not in ('owner', 'contador', 'sistema')
     and (nullif(btrim(coalesce(new.cuenta_iban, '')), '') is not null
          or nullif(btrim(coalesce(new.email, '')), '') is not null
          or nullif(btrim(coalesce(new.whatsapp, '')), '') is not null
          or coalesce(new.notificar_pago, 'no') <> 'no'
          or new.is_active is not true) then
    raise exception 'SOLO_DUENO: la cuenta, el correo, el WhatsApp y el aviso de pago de un proveedor nuevo los carga el dueño o el contador'
      using errcode = '42501';
  end if;

  -- Anotación: cada columna de pago, el nombre y los alias que cambian; en el alta, las que traen valor.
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
  'AUD-277 + D-3: datos de pago e is_active de suppliers solo los cambian owner y contador (o sistema); alta de cajero/manager sin cuenta, correo ni WhatsApp; borrar solo owner; anota en suppliers_bitacora. Mig 215, 245.';

-- ── 4. Cédula, razón social e identidad (231 + D-3 + emite_fe) ───────────────────────────────────────────────
-- Cédula, tipo, razón social y la identidad nueva (emite_fe, sin_fe_*, razon_social_origen, fusionado_en): owner y
-- contador (o sistema, o las funciones de la 231 con su marca). Alta: cajero y manager ponen la cédula SOLO por
-- proveedor_alta (marca satori.proveedor_245, que vale solo en el INSERT). Lo demás es lo de la 231, igual.
create or replace function public._suppliers_cedula()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol  text := public._proveedor_rol();
  v_int  boolean := coalesce(current_setting('satori.proveedor_231', true), '') = 'si';
  v_alta boolean := coalesce(current_setting('satori.proveedor_245', true), '') = 'si';
  v_priv boolean := v_rol in ('owner', 'contador', 'sistema');
begin
  new.cedula := public._cedula_norm(new.cedula);
  new.razon_social := nullif(btrim(coalesce(new.razon_social, '')), '');
  new.sin_fe_motivo := nullif(btrim(coalesce(new.sin_fe_motivo, '')), '');
  if tg_op = 'INSERT' then
    if (new.cedula is not null or new.cedula_tipo is not null or new.razon_social is not null)
       and not v_int and not v_alta and not v_priv then
      raise exception 'SOLO_DUENO: la cédula de un proveedor nuevo se carga con el alta de proveedor (o la carga el dueño)' using errcode = '42501';
    end if;
    if (new.emite_fe <> 'sin_definir' or new.sin_fe_confirmado_en is not null or new.fusionado_en is not null
        or new.razon_social_origen is not null)
       and not v_int and not v_alta and not v_priv then
      raise exception 'SOLO_DUENO: la identidad de un proveedor nuevo se carga con el alta de proveedor' using errcode = '42501';
    end if;
    if new.cedula is null then new.cedula_origen := null;
    elsif new.cedula_origen is null then new.cedula_origen := 'manual';
    end if;
    if new.cedula is not null and new.emite_fe = 'sin_definir' then new.emite_fe := 'si'; end if;
    if new.razon_social is null then new.razon_social_origen := null;
    elsif new.razon_social_origen is null then
      new.razon_social_origen := case when new.cedula_origen in ('vinculo', 'fe_nombre', 'fe_alta') then 'fe' else 'manual' end;
    end if;
    if new.cedula is not null then
      insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
      values (new.id, new.name, 'alta', 'cedula', null, new.cedula, auth.uid(), v_rol);
    end if;
    insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
    values (new.id, new.name, 'alta', 'emite_fe', null,
            new.emite_fe || case when new.emite_fe = 'no' and new.sin_fe_confirmado_en is null then ' (por confirmar)' else '' end,
            auth.uid(), v_rol);
    return new;
  end if;

  -- UPDATE: la identidad nueva (fuera de la cédula) solo owner/contador/sistema o las funciones de la 231.
  if (new.emite_fe, new.sin_fe_motivo, new.sin_fe_por, new.sin_fe_confirmado_por, new.sin_fe_confirmado_en, new.fusionado_en)
     is distinct from (old.emite_fe, old.sin_fe_motivo, old.sin_fe_por, old.sin_fe_confirmado_por, old.sin_fe_confirmado_en, old.fusionado_en)
     and not v_int and not v_priv then
    raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar si el proveedor emite FE' using errcode = '42501';
  end if;
  if (new.cedula, new.cedula_tipo, new.razon_social, new.cedula_origen, new.razon_social_origen)
     is distinct from (old.cedula, old.cedula_tipo, old.razon_social, old.cedula_origen, old.razon_social_origen) then
    if not v_int and not v_priv then
      raise exception 'SOLO_DUENO: solo el dueño o el contador pueden cambiar la cédula del proveedor' using errcode = '42501';
    end if;
    if new.cedula is null then
      new.cedula_origen := null;
    elsif new.cedula is distinct from old.cedula and (new.cedula_origen is not distinct from old.cedula_origen) then
      new.cedula_origen := 'manual';
    end if;
    if new.razon_social is null then
      new.razon_social_origen := null;
    elsif new.razon_social is distinct from old.razon_social
          and (new.razon_social_origen is not distinct from old.razon_social_origen) then
      new.razon_social_origen := case when v_int then 'fe' else 'manual' end;
    end if;
    if new.cedula is distinct from old.cedula then
      insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
      values (new.id, new.name, 'cambio', 'cedula', old.cedula, new.cedula, auth.uid(), v_rol);
    end if;
    if new.razon_social is distinct from old.razon_social then
      insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
      values (new.id, new.name, 'cambio', 'razon_social', old.razon_social, new.razon_social, auth.uid(), v_rol);
    end if;
  end if;

  -- emite_fe sigue a la cédula (no frena los caminos de la 231: desvincular deja la cédula en null).
  if new.cedula is null and new.emite_fe = 'si' then new.emite_fe := 'sin_definir'; end if;
  if new.cedula is not null and new.emite_fe = 'sin_definir' then new.emite_fe := 'si'; end if;
  if new.emite_fe <> 'no' then
    new.sin_fe_motivo := null; new.sin_fe_por := null; new.sin_fe_confirmado_por := null; new.sin_fe_confirmado_en := null;
  end if;
  if (new.emite_fe, new.sin_fe_confirmado_en) is distinct from (old.emite_fe, old.sin_fe_confirmado_en) then
    insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
    values (new.id, new.name, 'cambio', 'emite_fe',
            old.emite_fe || case when old.emite_fe = 'no' and old.sin_fe_confirmado_en is null then ' (por confirmar)' else '' end,
            new.emite_fe || case when new.emite_fe = 'no' and new.sin_fe_confirmado_en is null then ' (por confirmar)' else '' end,
            auth.uid(), v_rol);
  end if;
  return new;
end
$$;
comment on function public._suppliers_cedula() is
  'Mig 231 + 245. Normaliza la cédula; cédula, razón social e identidad (emite_fe, sin_fe_*, fusionado_en) solo owner y contador (o sistema / funciones 231); cajero y manager solo al crear por proveedor_alta. emite_fe sigue a la cédula. Anota en suppliers_bitacora.';

-- ── 5. `no emite FE` confirmado → proveedor_compras_config (207) ─────────────────────────────────────────────
-- Solo donde el local no tiene decisión (emite_fe null). Al dejar de ser «no» confirmado, vuelve a null lo que quedó en false.
create function public._suppliers_sin_fe_config()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_antes   boolean := tg_op = 'UPDATE' and old.emite_fe = 'no' and old.sin_fe_confirmado_en is not null;
  v_despues boolean := new.emite_fe = 'no' and new.sin_fe_confirmado_en is not null;
begin
  if v_despues and not v_antes then
    insert into public.proveedor_compras_config as g (supplier_id, location_id, emite_fe)
    select new.id, l.id, false from public.locations l where l.is_active
    on conflict (supplier_id, location_id) do update set emite_fe = false where g.emite_fe is null;
  elsif v_antes and not v_despues then
    update public.proveedor_compras_config g set emite_fe = null where g.supplier_id = new.id and g.emite_fe = false;
  end if;
  return null;
end
$$;
create trigger trg_suppliers_sin_fe_config after insert or update of emite_fe, sin_fe_confirmado_en on public.suppliers
  for each row execute function public._suppliers_sin_fe_config();

-- ── 6. Política de UPDATE: suma al contador (D-3). Insert y delete quedan como en la 215 ─────────────────────
alter policy suppliers_op_update on public.suppliers
  using (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role, 'contador'::user_role]))
  with check (get_my_role() = any (array['owner'::user_role, 'manager'::user_role, 'cajero'::user_role, 'contador'::user_role]));

-- ── 7. Aviso de cambio de cuenta (prevención de fraude) ──────────────────────────────────────────────────────
-- Lee la bitácora (inmutable: nadie borra el aviso). security_invoker: vale la RLS de la bitácora (owner y contador).
create view public.proveedores_aviso_cuenta_pago with (security_invoker = true) as
  select b.id, b.supplier_id, b.proveedor, b.accion, b.antes, b.despues, b.por, b.rol, b.en
    from public.suppliers_bitacora b
   where b.columna = 'cuenta_iban' and b.rol not in ('owner', 'sistema');
comment on view public.proveedores_aviso_cuenta_pago is
  'Mig 245. Cuenta IBAN de un proveedor puesta o cambiada por alguien que NO es el dueño (hoy solo el contador puede, D-3). Para que el dueño lo vea (la pantalla viene después). IBAN enmascarado, como en la bitácora.';
revoke all on table public.proveedores_aviso_cuenta_pago from public, anon, authenticated;
grant select on table public.proveedores_aviso_cuenta_pago to authenticated;

-- ── 8. Búsqueda ──────────────────────────────────────────────────────────────────────────────────────────────
-- Una lista: proveedores (activos primero), emisores de FE que no son un proveedor activo, y la caché de Hacienda que no
-- es ninguno de los anteriores. Nunca la cédula de un receptor. Sin montos. Régimen y situación solo owner y contador.
create function public.proveedor_buscar(p_texto text, p_limite integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol   text := public._proveedor_rol();
  v_txt   text := btrim(coalesce(p_texto, ''));
  v_ced   text;
  v_n     text := public._proveedor_norm(p_texto);
  v_lim   integer := least(greatest(coalesce(p_limite, 20), 1), 50);
  v_ger   boolean;
begin
  if v_rol is null or v_rol not in ('owner', 'contador', 'manager', 'cajero') then
    raise exception 'Buscar proveedores lo hacen el dueño, el contador, el encargado o el cajero' using errcode = '42501';
  end if;
  v_ger := v_rol in ('owner', 'contador');
  if v_txt ~ '^[0-9 .\-]+$' then
    v_ced := public._cedula_norm(v_txt);
    if v_ced is null or length(v_ced) < 3 then return '[]'::jsonb; end if;
    v_n := null;
  elsif v_n is null or length(v_n) < 2 then
    return '[]'::jsonb;
  end if;

  return coalesce((
    with rec as materialized (select public._cedula_norm(r.cedula) as cedula from public.fe_receptores r),
    fe as materialized (
      select k.emisor_cedula as cedula, count(*) as n_fe, max(k.fecha_emision) as ultima,
             (array_agg(k.emisor_nombre_comercial order by k.fecha_emision desc nulls last, k.clave desc))[1] as nc,
             (array_agg(k.emisor_nombre order by k.fecha_emision desc nulls last, k.clave desc))[1] as nr,
             (array_agg(k.emisor_tipo_id order by k.fecha_emision desc nulls last, k.clave desc))[1] as tipo
        from public.fe_comprobantes k
       where k.emisor_cedula is not null
         and k.emisor_cedula not in (select rec.cedula from rec where rec.cedula is not null)
       group by k.emisor_cedula),
    prov as (
      select s.id, s.name, s.razon_social, s.cedula, s.is_active, s.emite_fe, s.fusionado_en, s.category,
             coalesce((select fe.n_fe from fe where fe.cedula = s.cedula), 0) as n_fe
        from public.suppliers s
       where (s.cedula is null or s.cedula not in (select rec.cedula from rec where rec.cedula is not null))
         and (case when v_ced is not null then strpos(coalesce(s.cedula, ''), v_ced) > 0
                   else strpos(coalesce(public._proveedor_norm(s.name), ''), v_n) > 0
                     or strpos(coalesce(public._proveedor_norm(s.razon_social), ''), v_n) > 0
                     or exists (select 1 from unnest(coalesce(s.aliases, '{}')) a where strpos(coalesce(public._proveedor_norm(a), ''), v_n) > 0)
              end)),
    emi as (
      select fe.* from fe
       where not exists (select 1 from public.suppliers s where s.is_active and s.cedula = fe.cedula)
         and (case when v_ced is not null then strpos(fe.cedula, v_ced) > 0
                   else strpos(coalesce(public._proveedor_norm(fe.nc), ''), v_n) > 0
                     or strpos(coalesce(public._proveedor_norm(fe.nr), ''), v_n) > 0 end)),
    hac as (
      select h.* from public.hacienda_contribuyentes h
       where h.resultado = 'ok'
         and h.cedula not in (select rec.cedula from rec where rec.cedula is not null)
         and not exists (select 1 from public.suppliers s where s.is_active and s.cedula = h.cedula)
         and not exists (select 1 from fe where fe.cedula = h.cedula)
         and (case when v_ced is not null then strpos(h.cedula, v_ced) > 0
                   else strpos(coalesce(public._proveedor_norm(h.nombre), ''), v_n) > 0 end)),
    todo as (
      select case when prov.is_active then 0 else 3 end as orden, prov.n_fe, prov.name as nom,
             jsonb_build_object('tipo', 'proveedor', 'supplier_id', prov.id, 'nombre', prov.name, 'razon_social', prov.razon_social,
                                'cedula', prov.cedula, 'activo', prov.is_active, 'emite_fe', prov.emite_fe,
                                'fusionado_en', prov.fusionado_en, 'categoria', prov.category, 'n_fe', prov.n_fe) as j
        from prov
      union all
      select 1, emi.n_fe, coalesce(nullif(btrim(emi.nc), ''), emi.nr),
             jsonb_build_object('tipo', 'emisor', 'cedula', emi.cedula, 'nombre', coalesce(nullif(btrim(emi.nc), ''), emi.nr),
                                'razon_social', emi.nr, 'cedula_tipo', emi.tipo, 'n_fe', emi.n_fe, 'ultima', emi.ultima)
        from emi
      union all
      select 2, 0, hac.nombre,
             jsonb_build_object('tipo', 'hacienda', 'cedula', hac.cedula, 'nombre', hac.nombre, 'razon_social', hac.nombre,
                                'cedula_tipo', hac.tipo_identificacion, 'n_fe', 0)
             || case when v_ger then jsonb_build_object('regimen', hac.regimen, 'situacion', hac.situacion) else '{}'::jsonb end
        from hac)
    select jsonb_agg(t.j order by t.orden, t.n_fe desc, t.nom collate "C")
      from (select * from todo order by orden, n_fe desc, nom collate "C" limit v_lim) t), '[]'::jsonb);
end
$$;
comment on function public.proveedor_buscar(text, integer) is
  'Mig 245. Busca por cédula (solo dígitos) o por nombre/alias/razón social en proveedores, emisores de FE y caché de Hacienda. Owner, contador, manager, cajero. Nunca devuelve la cédula de un receptor (fe_receptores). Sin montos.';

-- ── 9. Alta ──────────────────────────────────────────────────────────────────────────────────────────────────
create function public.proveedor_alta(
  p_cedula          text,
  p_emite_fe        text,
  p_nombre          text,
  p_categoria       text    default null,
  p_moneda          text    default 'CRC',
  p_ciclo_pago      text    default 'Semanal',
  p_metodo_pago     text    default 'Efectivo',
  p_sin_fe_motivo   text    default null,
  p_razon_social    text    default null,
  p_contacto        text    default null,
  p_cuenta_iban     text    default null,
  p_email           text    default null,
  p_whatsapp        text    default null,
  p_notificar_pago  text    default 'no',
  p_documento_id    uuid    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol     text := public._proveedor_rol();
  v_ger     boolean;
  v_emite   text := lower(btrim(coalesce(p_emite_fe, '')));
  v_ced     text := public._cedula_norm(p_cedula);
  v_ced_fe  text;
  v_corr    boolean := false;
  v_nombre  text := nullif(btrim(coalesce(p_nombre, '')), '');
  v_motivo  text := nullif(btrim(coalesce(p_sin_fe_motivo, '')), '');
  v_rs      text;
  v_rs_or   text;
  v_tipo    text;
  v_nom_fe  text;
  v_sup     public.suppliers;
  v_id      uuid;
  v_dups    uuid[];
  v_vueltas integer := 0;
begin
  if v_rol is null or v_rol not in ('owner', 'contador', 'manager', 'cajero') then
    raise exception 'Dar de alta un proveedor lo hacen el dueño, el contador, el encargado o el cajero' using errcode = '42501';
  end if;
  v_ger := v_rol in ('owner', 'contador');

  -- Datos de pago: solo owner y contador (215 + D-3). El error sale antes que cualquier dato del proveedor.
  if not v_ger and (nullif(btrim(coalesce(p_cuenta_iban, '')), '') is not null
                    or nullif(btrim(coalesce(p_email, '')), '') is not null
                    or nullif(btrim(coalesce(p_whatsapp, '')), '') is not null
                    or coalesce(nullif(btrim(p_notificar_pago), ''), 'no') <> 'no') then
    raise exception 'SOLO_DUENO: la cuenta, el correo, el WhatsApp y el aviso de pago los carga el dueño o el contador' using errcode = '42501';
  end if;

  -- Identidad obligatoria: cédula con «emite FE», o «no emite FE» con motivo.
  if v_emite not in ('si', 'no') then
    raise exception 'IDENTIDAD_REQUERIDA: un proveedor nuevo lleva cédula o «no emite FE» con el motivo' using errcode = '22023';
  end if;

  -- La foto con FE enlazada: manda la cédula del emisor de la FE (la IA a veces lee mal la cédula de la foto).
  if p_documento_id is not null then
    select k.emisor_cedula into v_ced_fe
      from public.documents d join public.fe_comprobantes k on k.clave = d.clave_fe
     where d.id = p_documento_id and k.emisor_cedula is not null
       and not exists (select 1 from public.fe_receptores r where public._cedula_norm(r.cedula) = k.emisor_cedula)
     limit 1;
    if v_ced_fe is not null and v_ced_fe is distinct from v_ced then
      v_corr := v_ced is not null;
      v_ced := v_ced_fe;
      if v_emite = 'no' then v_emite := 'si'; v_motivo := null; end if;
    end if;
  end if;

  if v_ced is not null then
    if v_ced !~ '^[0-9A-Z]{9,20}$' then
      raise exception 'CEDULA_INVALIDA: la cédula lleva de 9 a 20 letras o números' using errcode = '22023';
    end if;
    if exists (select 1 from public.fe_receptores r where public._cedula_norm(r.cedula) = v_ced) then
      raise exception 'CEDULA_RECEPTOR: esa cédula es la nuestra (receptor de las facturas), no la del proveedor' using errcode = '22023';
    end if;
  end if;
  if v_emite = 'si' and v_ced is null then
    raise exception 'IDENTIDAD_REQUERIDA: con «emite FE» la cédula es obligatoria' using errcode = '22023';
  end if;
  if v_emite = 'no' and (v_motivo is null or length(v_motivo) < 3 or length(v_motivo) > 500) then
    raise exception 'IDENTIDAD_REQUERIDA: con «no emite FE» escribí el motivo (de 3 a 500 caracteres)' using errcode = '22023';
  end if;

  -- Mismo proveedor: por cédula entre activos (el índice único de la 231); con «no emite FE» sin cédula, por nombre.
  if v_ced is not null then
    perform pg_advisory_xact_lock(hashtextextended('proveedor-231:' || v_ced, 231));
    select * into v_sup from public.suppliers s where s.is_active and s.cedula = v_ced;
    if not found then
      -- un proveedor unido (inactivo) con esa cédula lleva al que quedó
      select * into v_sup from public.suppliers s where s.cedula = v_ced and s.fusionado_en is not null order by s.updated_at desc limit 1;
      while found and v_sup.fusionado_en is not null and v_vueltas < 10 loop
        v_vueltas := v_vueltas + 1;
        select * into v_sup from public.suppliers s where s.id = v_sup.fusionado_en;
      end loop;
      if found and not v_sup.is_active then v_sup := null; end if;
      -- decisión del dueño (10-dic): un proveedor DESACTIVADO (no unido) con esa cédula no se duplica ni se reactiva acá;
      -- se devuelve para que la pantalla diga «Ya existe desactivado: lo reactiva el dueño».
      if v_sup.id is null then
        select * into v_sup from public.suppliers s
         where s.cedula = v_ced and not s.is_active and s.fusionado_en is null
         order by s.updated_at desc, s.id limit 1;
        if found then
          return jsonb_build_object('accion', 'ya_existe_desactivado', 'supplier_id', v_sup.id, 'nombre', v_sup.name,
                                    'cedula', v_sup.cedula, 'emite_fe', v_sup.emite_fe, 'cedula_corregida_por_fe', v_corr);
        end if;
      end if;
    end if;
  else
    v_nombre := coalesce(v_nombre, '');
    perform pg_advisory_xact_lock(hashtextextended('proveedor-245:' || coalesce(public._proveedor_norm(v_nombre), ''), 245));
    select * into v_sup from public.suppliers s
     where s.is_active and public._proveedor_norm(v_nombre) is not null
       and (public._proveedor_norm(s.name) = public._proveedor_norm(v_nombre)
            or exists (select 1 from unnest(coalesce(s.aliases, '{}')) a where public._proveedor_norm(a) = public._proveedor_norm(v_nombre)))
     order by s.created_at, s.id limit 1;
  end if;
  if v_sup.id is not null then
    return jsonb_build_object('accion', 'existente', 'supplier_id', v_sup.id, 'nombre', v_sup.name, 'cedula', v_sup.cedula,
                              'emite_fe', v_sup.emite_fe, 'cedula_corregida_por_fe', v_corr);
  end if;

  -- Razón social: FE recibida → caché de Hacienda → lo que escribió la persona.
  if v_ced is not null then
    select left(nullif(btrim(k.emisor_nombre), ''), 200), case when k.emisor_tipo_id ~ '^[0-9]{2}$' then k.emisor_tipo_id end,
           left(coalesce(nullif(btrim(k.emisor_nombre_comercial), ''), nullif(btrim(k.emisor_nombre), '')), 200)
      into v_rs, v_tipo, v_nom_fe
      from public.fe_comprobantes k where k.emisor_cedula = v_ced
     order by k.fecha_emision desc nulls last, k.clave desc limit 1;
    if v_rs is not null then
      v_rs_or := 'fe';
      v_nombre := coalesce(v_nombre, v_nom_fe);
    else
      select left(nullif(btrim(h.nombre), ''), 200), h.tipo_identificacion into v_rs, v_tipo
        from public.hacienda_contribuyentes h where h.cedula = v_ced and h.resultado = 'ok';
      if v_rs is not null then v_rs_or := 'hacienda'; v_nombre := coalesce(v_nombre, v_rs); end if;
    end if;
  end if;
  if v_rs is null then
    v_rs := left(nullif(btrim(coalesce(p_razon_social, '')), ''), 200);
    if v_rs is not null then v_rs_or := 'manual'; end if;
  end if;
  v_nombre := left(coalesce(nullif(btrim(v_nombre), ''), v_rs), 200);
  if v_nombre is null then
    raise exception 'NOMBRE_REQUERIDO: escribí el nombre del proveedor' using errcode = '22023';
  end if;

  -- Posibles duplicados por nombre entre activos sin cédula (para la pantalla; no frena: unir es del PR 7).
  select coalesce(array_agg(s.id order by s.id), '{}') into v_dups
    from public.suppliers s
   where s.is_active and s.cedula is null and public._proveedor_norm(v_nombre) is not null
     and (public._proveedor_norm(s.name) = public._proveedor_norm(v_nombre)
          or exists (select 1 from unnest(coalesce(s.aliases, '{}')) a where public._proveedor_norm(a) = public._proveedor_norm(v_nombre)));

  perform set_config('satori.proveedor_245', 'si', true);
  insert into public.suppliers (name, category, contact, moneda, ciclo_pago, metodo_pago, cuenta_iban, email, whatsapp,
                                notificar_pago, is_active, cedula, cedula_tipo, razon_social, cedula_origen,
                                razon_social_origen, emite_fe, sin_fe_motivo, sin_fe_por, sin_fe_confirmado_por, sin_fe_confirmado_en)
  values (v_nombre, nullif(btrim(coalesce(p_categoria, '')), ''), nullif(btrim(coalesce(p_contacto, '')), ''),
          coalesce(nullif(btrim(p_moneda), ''), 'CRC'), coalesce(nullif(btrim(p_ciclo_pago), ''), 'Semanal'),
          coalesce(nullif(btrim(p_metodo_pago), ''), 'Efectivo'),
          coalesce(nullif(btrim(p_cuenta_iban), ''), ''), nullif(btrim(coalesce(p_email, '')), ''),
          nullif(btrim(coalesce(p_whatsapp, '')), ''), coalesce(nullif(btrim(p_notificar_pago), ''), 'no'),
          true, v_ced, v_tipo, v_rs, case when v_ced is not null then case when v_rs_or = 'fe' then 'fe_alta' else 'manual' end end,
          v_rs_or, v_emite,
          case when v_emite = 'no' then v_motivo end,
          case when v_emite = 'no' then auth.uid() end,
          case when v_emite = 'no' and v_ger then auth.uid() end,
          case when v_emite = 'no' and v_ger then now() end)
  returning id into v_id;
  perform set_config('satori.proveedor_245', '', true);

  return jsonb_build_object('accion', 'creado', 'supplier_id', v_id, 'nombre', v_nombre, 'cedula', v_ced, 'emite_fe', v_emite,
                            'sin_fe_por_confirmar', v_emite = 'no' and not v_ger, 'razon_social_origen', v_rs_or,
                            'cedula_corregida_por_fe', v_corr, 'posibles_duplicados', to_jsonb(v_dups));
exception when others then
  perform set_config('satori.proveedor_245', '', true);
  raise;
end
$$;
comment on function public.proveedor_alta(text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid) is
  'Mig 245. Único camino de alta con identidad (cédula o «no emite FE» con motivo). Devuelve el existente por cédula (o por nombre sin cédula). La FE de la foto manda sobre la cédula leída. Nunca la cédula del receptor. Datos de pago solo owner y contador. Owner, contador, manager, cajero.';

-- ── 10. Permisos ─────────────────────────────────────────────────────────────────────────────────────────────
revoke all on function public._suppliers_sin_fe_config(), public.proveedor_buscar(text, integer),
                       public.proveedor_alta(text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.proveedor_buscar(text, integer),
                          public.proveedor_alta(text, text, text, text, text, text, text, text, text, text, text, text, text, text, uuid)
  to authenticated;
-- create or replace conserva los permisos de la 215 / 231; se repiten por si acaso
revoke all on function public._suppliers_guarda_pago(), public._suppliers_cedula() from public, anon, authenticated;

-- ── 11. Verificación (si algo no quedó como se espera, aborta toda la migración) ─────────────────────────────
do $verif245$
declare
  f text;
begin
  foreach f in array array['public._suppliers_guarda_pago()', 'public._suppliers_cedula()', 'public._suppliers_sin_fe_config()',
                           'public.proveedor_buscar(text,integer)',
                           'public.proveedor_alta(text,text,text,text,text,text,text,text,text,text,text,text,text,text,uuid)'] loop
    if not (select p.prosecdef and p.proconfig::text like '%search_path=public, pg_temp%' from pg_proc p where p.oid = f::regprocedure) then
      raise exception '245: % tiene que ser SECURITY DEFINER con search_path fijo', f;
    end if;
    if has_function_privilege('anon', f, 'execute') then
      raise exception '245: anon puede ejecutar %', f;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.hacienda_contribuyentes', 'SELECT')
     or has_table_privilege('authenticated', 'public.hacienda_contribuyentes', 'INSERT')
     or has_table_privilege('authenticated', 'public.hacienda_contribuyentes', 'UPDATE')
     or has_table_privilege('anon', 'public.proveedores_aviso_cuenta_pago', 'SELECT') then
    raise exception '245: la caché o el aviso quedaron abiertos';
  end if;
  if exists (select 1 from public.suppliers s where (s.cedula is not null) <> (s.emite_fe = 'si')) then
    raise exception '245: el relleno no dejó si = con cédula y sin_definir = sin cédula';
  end if;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'suppliers' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')) <> 3 then
    raise exception '245: suppliers tiene que seguir con 3 políticas de escritura';
  end if;
end
$verif245$;

commit;
