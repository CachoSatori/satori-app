-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 231 · Proveedor único: la cédula vive en el proveedor (SPEC-flujo-compras-stock C-5)   ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Problema (spec §1.2 hueco 3): `suppliers` no tiene cédula. El puente con la factura electrónica es
-- `fe_emisor_proveedor` (207: cédula del emisor → proveedor, PK por cédula, lo carga el owner). Un emisor sin vínculo no
-- tiene proveedor en Caja (sus notas de crédito no tienen dónde abrir saldo, M5) y nada impide que dos proveedores
-- activos sean la misma empresa.
--
-- Qué hace (contrato C-5; sin borrar ni reescribir nada de Caja):
--   1. `suppliers` + `cedula` (normalizada: solo letras y números, mayúsculas), `cedula_tipo` (tipo de identificación de
--      la FE), `razon_social` (nombre legal de la FE) y `cedula_origen` (cómo llegó: vinculo · fe_nombre · fe_alta ·
--      manual). Se rellenan desde los vínculos activos de hoy (prod 5-dic: 21; 0 proveedores con dos cédulas).
--   2. Índice único parcial `suppliers_cedula_activa_uq` (cedula) entre ACTIVOS: dos proveedores activos con la misma
--      cédula se rechazan (23505). Prod 5-dic: 0 pares → va directo (no hay limpieza previa).
--   3. Una sola fuente: manda `suppliers.cedula`. `fe_emisor_proveedor` pasa a DERIVARSE (sigue siendo tabla: la leen
--      207/209/211/212/216 y no se toca ninguna de esas funciones):
--        · cambiar la cédula o el «activo» de un proveedor actualiza su fila de vínculo (trigger AFTER en suppliers);
--        · la pantalla de hoy (Cruce → Ficha, `vincularEmisor`, escribe directo en fe_emisor_proveedor) sigue andando:
--          un trigger BEFORE en fe_emisor_proveedor lleva el cambio al proveedor (pone la cédula en el nuevo y se la saca
--          al anterior). Rechaza vincular a un proveedor inactivo o que ya tiene OTRA cédula (1 proveedor = 1 cédula).
--      Invariante: vínculo activo (cédula C → proveedor P) ⇔ P activo y P.cedula = C.
--   4. Destino explícito de un emisor que no es proveedor: `fe_emisor_destino` (decisión de una persona, solo inserción
--      con «vigente», como fe_emisor_gasto). Hoy un solo destino: `no_proveedor`. Cuentan también como destino un gasto
--      (217) o un servicio (211) vigentes del emisor.
--   5. Emisor NUEVO: `_proveedor_resolver_emisor` (proveedor activo sin cédula con el mismo nombre o alias → se le pone
--      la cédula; ninguno → alta «desde la factura»; dos o más → no decide y queda listado como «ambiguo»; un emisor que
--      una persona ya decidió —desvinculado a mano, proveedor dado de baja, marca quitada— tampoco: queda «a mano»). Corre:
--        · sola al entrar una FE (trigger AFTER INSERT en fe_comprobantes) SOLO si `fe_ajustes.proveedor_alta_auto` está
--          encendido (arranca APAGADO: lo enciende el dueño por SQL con firma, como `cruce_exacta_auto` de la 216). Nunca
--          frena la ingesta: si falla, deja un WARNING y el emisor queda en la lista de pendientes;
--        · a pedido del dueño: `fe_emisores_resolver(aplicar)` (aplicar = false solo dice qué haría).
--   6. RPC (SECURITY DEFINER, search_path fijo, rol adentro → 42501):
--        `proveedor_alta_desde_fe(cedula)`                     owner: alta con los datos de la última FE del emisor.
--        `fe_emisor_no_es_proveedor(cedula, nota)` / `fe_emisor_destino_quitar(cedula, nota)`   owner y contador.
--        `fe_emisores_sin_destino(local)` / `fe_emisores_no_proveedor()`   owner y contador (el manager no: la tarjeta
--                                                              es del dueño y la nota es de gerencia).
--        `fe_emisores_resolver(aplicar)`                       owner.
--        `proveedores_duplicados()`                            owner: candidatos a duplicado (misma cédula; mismo nombre
--                                                              normalizado; un nombre contenido en otro) con conteos.
--
-- No toca: cash_movements (ninguna función de la 231 lo escribe ni lo lee para escribir), supplier_credits,
-- credit_applications, apply/create/delete_supplier_credit, reemplazar_pago_caja, `_suppliers_guarda_pago` (215; su
-- bitácora sí recibe las filas de cédula), fe_ingestar ni la Edge fe-ingesta, ninguna función 207–224, sagrados.
-- Duplicados por NOMBRE (no por cédula): NO se fusionan acá. Candidatos y procedimiento en PASE-231 §6 (decide el dueño).
-- Multi-local: el proveedor y la cédula son compartidos entre locales (spec §2.8); lo que es por local
-- (`proveedor_compras_config`, gasto, servicio) no cambia. La lista de pendientes filtra por el local de la FE.
-- Guarda (R13): si falta 207/209/211/215/217, si `_suppliers_guarda_pago` o `fe_receptores_sello` vivas no son las de
-- prod (md5 de prosrc leído en PROD en solo lectura el 5-dic, ledger 224), si los triggers de suppliers /
-- fe_emisor_proveedor / fe_comprobantes no son los esperados, si un proveedor tiene dos vínculos activos o si algo de la
-- 231 ya existe: se para sin tocar nada.
-- Vuelta atrás: scripts/sql/231_rollback.sql. Pruebas: scripts/sql/231_pruebas.py (batería, mutaciones, contrato de Caja, P2).

-- ── 0. Guarda ────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda231$
declare
  o text;
begin
  foreach o in array array['public.suppliers', 'public.fe_emisor_proveedor', 'public.fe_comprobantes', 'public.fe_ajustes',
                           'public.fe_emisor_gasto', 'public.fe_emisor_servicio', 'public.suppliers_bitacora'] loop
    if to_regclass(o) is null then
      raise exception '231: falta % (207/209/211/215/217): se para sin tocar nada', o;
    end if;
  end loop;
  if to_regprocedure('public._fe_rol_compras()') is null or to_regprocedure('public._fe_puede_local(text)') is null
     or to_regprocedure('public.fe_corte_historico()') is null or to_regprocedure('public.get_my_role()') is null then
    raise exception '231: faltan _fe_rol_compras / _fe_puede_local / fe_corte_historico / get_my_role: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'suppliers' and column_name in ('cedula', 'cedula_tipo', 'razon_social', 'cedula_origen'))
     or exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'fe_ajustes' and column_name = 'proveedor_alta_auto')
     or to_regclass('public.fe_emisor_destino') is not null
     or to_regprocedure('public._proveedor_resolver_emisor(text,text)') is not null then
    raise exception '231: algo de la 231 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public._suppliers_guarda_pago()'::regprocedure)
       is distinct from '91acdec3cec3d0e3510db281ac3f641f' then
    raise exception '231: public._suppliers_guarda_pago no es la de la 215 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = 'public.fe_receptores_sello()'::regprocedure)
       is distinct from 'ffb4f02ca8585c79169bd1b30ef65577' then
    raise exception '231: public.fe_receptores_sello no es la de la 199 (md5 distinto): se para sin tocar nada';
  end if;
  if (select coalesce(string_agg(t.tgname, ',' order by t.tgname), '') from pg_trigger t
       where t.tgrelid = 'public.suppliers'::regclass and not t.tgisinternal) <> 'trg_suppliers_guarda_pago,trg_suppliers_updated_at'
     or (select coalesce(string_agg(t.tgname, ',' order by t.tgname), '') from pg_trigger t
          where t.tgrelid = 'public.fe_emisor_proveedor'::regclass and not t.tgisinternal) <> 'trg_fe_emisor_proveedor_sello'
     or exists (select 1 from pg_trigger t where t.tgrelid = 'public.fe_comprobantes'::regclass and not t.tgisinternal) then
    raise exception '231: los triggers de suppliers / fe_emisor_proveedor / fe_comprobantes no son los esperados: se para sin tocar nada';
  end if;
  if exists (select 1 from public.fe_emisor_proveedor ep where ep.activo group by ep.supplier_id having count(*) > 1) then
    raise exception '231: hay un proveedor con dos cédulas vinculadas activas: lo decide el dueño antes (PASE-231 §6): se para sin tocar nada';
  end if;
  if exists (select 1 from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
              where ep.activo and not s.is_active) then
    raise exception '231: hay un vínculo activo a un proveedor inactivo: lo decide el dueño antes (PASE-231 §6): se para sin tocar nada';
  end if;
end
$guarda231$;

-- ── 1. Normalización ─────────────────────────────────────────────────────────────────────────────────────────
create function public._cedula_norm(p text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select nullif(upper(regexp_replace(coalesce(p, ''), '[^0-9A-Za-z]', '', 'g')), '')
$$;
comment on function public._cedula_norm(text) is 'Mig 231. Cédula normalizada: solo letras y números, en mayúsculas; vacía = null.';

create function public._proveedor_norm(p text)
returns text
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select nullif(lower(regexp_replace(translate(coalesce(p, ''), 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'), '[^A-Za-z0-9]', '', 'g')), '')
$$;
comment on function public._proveedor_norm(text) is
  'Mig 231. Nombre de proveedor para comparar: sin tildes, sin espacios ni signos, en minúsculas. Vacío = null.';

-- ── 2. Columnas nuevas de suppliers y relleno desde los vínculos de hoy ──────────────────────────────────────
alter table public.suppliers
  add column cedula        text check (cedula is null or cedula ~ '^[0-9A-Z]{9,20}$'),
  add column cedula_tipo   text check (cedula_tipo is null or cedula_tipo ~ '^[0-9]{2}$'),
  add column razon_social  text check (razon_social is null or length(razon_social) <= 200),
  add column cedula_origen text check (cedula_origen is null or cedula_origen in ('vinculo', 'fe_nombre', 'fe_alta', 'manual'));
comment on column public.suppliers.cedula is
  'Mig 231. Cédula del proveedor (identidad fiscal). Única entre activos (suppliers_cedula_activa_uq). Manda sobre fe_emisor_proveedor, que se deriva de acá.';
comment on column public.suppliers.cedula_origen is
  'Mig 231. vinculo = venía del vínculo emisor → proveedor · fe_nombre = se puso sola por nombre igual · fe_alta = proveedor dado de alta desde la factura · manual.';

-- El relleno no es un cambio del proveedor: sin tocar updated_at (el trigger de la 001 lo pisaría).
alter table public.suppliers disable trigger trg_suppliers_updated_at;
update public.suppliers s
   set cedula = public._cedula_norm(ep.cedula),
       cedula_origen = 'vinculo',
       cedula_tipo = (select c.emisor_tipo_id from public.fe_comprobantes c
                       where c.emisor_cedula = ep.cedula and c.emisor_tipo_id ~ '^[0-9]{2}$'
                       order by c.fecha_emision desc nulls last, c.clave desc limit 1),
       razon_social = (select left(btrim(c.emisor_nombre), 200) from public.fe_comprobantes c
                        where c.emisor_cedula = ep.cedula and nullif(btrim(c.emisor_nombre), '') is not null
                        order by c.fecha_emision desc nulls last, c.clave desc limit 1)
  from public.fe_emisor_proveedor ep
 where ep.supplier_id = s.id and ep.activo;
alter table public.suppliers enable trigger trg_suppliers_updated_at;

create unique index suppliers_cedula_activa_uq on public.suppliers (cedula) where is_active and cedula is not null;

-- Las cédulas de los vínculos quedan iguales a la del proveedor (la PK ya las tenía normalizadas: prod 5-dic, 0 distintas).
do $relleno231$
begin
  if exists (select 1 from public.fe_emisor_proveedor ep join public.suppliers s on s.id = ep.supplier_id
              where ep.activo and s.cedula is distinct from ep.cedula) then
    raise exception '231: un vínculo activo tiene una cédula que no queda normalizada igual en el proveedor: se para sin tocar nada';
  end if;
end
$relleno231$;

-- ── 3. Destino explícito de un emisor (decisión de una persona) ──────────────────────────────────────────────
create table public.fe_emisor_destino (
  id              uuid        primary key default gen_random_uuid(),
  cedula          text        not null check (cedula ~ '^[0-9A-Z]{9,20}$'),
  destino         text        not null check (destino in ('no_proveedor')),
  nota            text        not null check (length(btrim(nota)) between 3 and 500),
  por             uuid        not null,
  rol             text        not null,
  en              timestamptz not null default now(),
  vigente         boolean     not null default true,
  reemplazada_por uuid,
  reemplazada_en  timestamptz,
  nota_baja       text        check (nota_baja is null or length(nota_baja) <= 500),
  constraint fe_emisor_destino_reemplazo_chk check (vigente = (reemplazada_en is null))
);
create unique index fe_emisor_destino_vigente_uq on public.fe_emisor_destino (cedula) where vigente;
comment on table public.fe_emisor_destino is
  'Mig 231. Emisor de FE que NO es proveedor (destino explícito). Solo inserción; quitarlo deja la fila vigente = false con quién y cuándo. La escriben SOLO fe_emisor_no_es_proveedor y fe_emisor_destino_quitar.';

create function public._fe_emisor_destino_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'fe_emisor_destino: las decisiones no se borran' using errcode = '42501';
  end if;
  if old.vigente is false or new.vigente is true
     or (new.id, new.cedula, new.destino, new.nota, new.por, new.rol, new.en)
        is distinct from (old.id, old.cedula, old.destino, old.nota, old.por, old.rol, old.en) then
    raise exception 'fe_emisor_destino: solo se da de baja, una vez' using errcode = '42501';
  end if;
  return new;
end
$$;
create trigger trg_fe_emisor_destino_inmutable before update or delete on public.fe_emisor_destino
  for each row execute function public._fe_emisor_destino_inmutable();

alter table public.fe_emisor_destino enable row level security;
-- Solo owner y contador (ronda 2): la nota es de gerencia y la tarjeta es del dueño. Sin location_id a propósito: el
-- emisor es una empresa (global, como suppliers); lo que es por local vive en fe_emisor_gasto / fe_emisor_servicio.
create policy fe_emisor_destino_leer on public.fe_emisor_destino
  for select to authenticated using ((select public.get_my_role())::text in ('owner', 'contador'));
revoke all on table public.fe_emisor_destino from public, anon, authenticated;
grant select on table public.fe_emisor_destino to authenticated;

-- ── 4. Interruptor del alta automática (arranca APAGADO) ─────────────────────────────────────────────────────
alter table public.fe_ajustes add column proveedor_alta_auto boolean not null default false;
comment on column public.fe_ajustes.proveedor_alta_auto is
  'Mig 231. Encendido: cada FE nueva (desde el corte, parseo ok) de un emisor sin proveedor ni destino lo resuelve sola (_proveedor_resolver_emisor). Lo cambia el dueño por SQL con firma; nadie lo escribe por la API.';

-- ── 5. Rol de quien escribe (mismo criterio que la 215) ──────────────────────────────────────────────────────
create function public._proveedor_rol()
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_claim text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
                           nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role');
begin
  if auth.uid() is not null then
    return coalesce(public.get_my_role()::text, 'sin_rol');
  elsif v_claim in ('anon', 'authenticated') then
    return 'sin_rol';
  end if;
  return 'sistema';
end
$$;

-- ── 6. suppliers: guarda de la cédula (BEFORE) y vínculo derivado (AFTER) ────────────────────────────────────
-- Cédula, tipo y razón social: solo el dueño (o el sistema, o las funciones de la 231, que ya miraron el rol).
-- Un alta de cajero o manager nace sin cédula. Cada cambio de cédula queda en suppliers_bitacora (215).
create function public._suppliers_cedula()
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
create trigger trg_suppliers_cedula before insert or update on public.suppliers
  for each row execute function public._suppliers_cedula();

-- La fila de fe_emisor_proveedor sigue al proveedor. Con el flag de la 231 puesto (lo pone el trigger de
-- fe_emisor_proveedor cuando el cambio vino de ahí) no hace nada: esa fila ya es la que se está escribiendo.
create function public._suppliers_vinculo_derivado()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('satori.vinculo_231', true), '') = 'si' then
    return null;
  end if;
  perform set_config('satori.vinculo_231', 'si', true);
  if tg_op = 'UPDATE' and old.cedula is not null
     and (old.cedula is distinct from new.cedula or not new.is_active) then
    update public.fe_emisor_proveedor ep set activo = false
     where ep.cedula = old.cedula and ep.supplier_id = new.id and ep.activo;
  end if;
  if new.cedula is not null and new.is_active then
    insert into public.fe_emisor_proveedor as ep (cedula, supplier_id, activo)
    values (new.cedula, new.id, true)
    on conflict (cedula) do update set supplier_id = excluded.supplier_id, activo = true
     where (ep.supplier_id, ep.activo) is distinct from (excluded.supplier_id, true);
  end if;
  perform set_config('satori.vinculo_231', '', true);
  return null;
exception when others then
  perform set_config('satori.vinculo_231', '', true);
  raise;
end
$$;
create trigger trg_suppliers_vinculo_derivado after insert or update of cedula, is_active on public.suppliers
  for each row execute function public._suppliers_vinculo_derivado();

-- ── 7. fe_emisor_proveedor: lo que escribe la pantalla de hoy se lleva al proveedor ──────────────────────────
create function public._fe_emisor_proveedor_a_supplier()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s public.suppliers;
begin
  if coalesce(current_setting('satori.vinculo_231', true), '') = 'si' then
    return new;                           -- la escribe el trigger de suppliers: ya está en sincronía
  end if;
  -- el rol primero (ronda 2): un manager recibe 42501 y no un 22023 que cuente algo del proveedor
  if public._proveedor_rol() not in ('owner', 'sistema') then
    raise exception 'SOLO_DUENO: el vínculo emisor → proveedor lo carga el dueño' using errcode = '42501';
  end if;
  new.cedula := public._cedula_norm(new.cedula);
  perform set_config('satori.vinculo_231', 'si', true);
  perform set_config('satori.proveedor_231', 'si', true);
  -- lo que tenía antes esta cédula deja de tenerla
  if tg_op = 'UPDATE' and old.activo and (old.supplier_id is distinct from new.supplier_id or not new.activo) then
    update public.suppliers x set cedula = null where x.id = old.supplier_id and x.cedula = old.cedula;
  end if;
  if new.activo then
    select * into s from public.suppliers x where x.id = new.supplier_id for update;
    if not found or not s.is_active then
      raise exception 'PROVEEDOR_INACTIVO: elegí un proveedor activo' using errcode = '22023';
    end if;
    if s.cedula is not null and s.cedula <> new.cedula then
      raise exception 'PROVEEDOR_CON_OTRA_CEDULA: ese proveedor ya tiene otra cédula; si son la misma empresa, lo decide el dueño (fusión)'
        using errcode = '22023';
    end if;
    -- otro proveedor activo con esta cédula (vínculo viejo inactivo): se la saca, para que quede uno solo
    update public.suppliers x set cedula = null where x.cedula = new.cedula and x.id <> new.supplier_id and x.is_active;
    if s.cedula is null then
      update public.suppliers x set cedula = new.cedula, cedula_origen = 'vinculo' where x.id = new.supplier_id;
    end if;
  end if;
  perform set_config('satori.proveedor_231', '', true);
  perform set_config('satori.vinculo_231', '', true);
  return new;
exception when others then
  perform set_config('satori.proveedor_231', '', true);
  perform set_config('satori.vinculo_231', '', true);
  raise;
end
$$;
create trigger trg_fe_emisor_proveedor_a_supplier before insert or update on public.fe_emisor_proveedor
  for each row execute function public._fe_emisor_proveedor_a_supplier();

-- ── 8. Resolver un emisor (interna) ──────────────────────────────────────────────────────────────────────────
-- Una persona ya decidió sobre este emisor (ronda 2, V20/V21): hay una fila de vínculo (aunque esté apagada: se
-- desvinculó a mano), un proveedor con esa cédula (aunque esté dado de baja), o una marca de destino (vigente o quitada)
-- o un gasto / servicio (vigente o dado de baja). El modo «auto» no lo toca: lo resuelve el dueño desde la tarjeta.
create function public._emisor_decidido_a_mano(p_cedula text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = p_cedula)
      or exists (select 1 from public.suppliers s where s.cedula = p_cedula)
      or exists (select 1 from public.fe_emisor_destino d where d.cedula = p_cedula)
      or exists (select 1 from public.fe_emisor_gasto g where g.cedula = p_cedula)
      or exists (select 1 from public.fe_emisor_servicio v where v.cedula = p_cedula)
$$;

-- p_modo: 'auto' (nombre o alias igual a UN proveedor activo sin cédula → se le pone; ninguno → alta; varios → no decide;
--                 nunca sobre un emisor que una persona ya decidió: _emisor_decidido_a_mano)
--         'alta' (siempre alta desde la factura: la pide el dueño).
-- Nunca toca un emisor que ya tiene proveedor o destino (gasto, servicio o no_proveedor vigentes).
create function public._proveedor_resolver_emisor(p_cedula text, p_modo text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ced  text := public._cedula_norm(p_cedula);
  c      record;
  v_nc   text;
  v_nr   text;
  v_ids  uuid[];
  v_id   uuid;
  v_nom  text;
begin
  if v_ced is null or v_ced !~ '^[0-9A-Z]{9,20}$' then
    raise exception 'Cédula inválida' using errcode = '22023';
  end if;
  if p_modo not in ('auto', 'alta') then
    raise exception 'Modo inválido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('proveedor-231:' || v_ced, 231));
  if exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = v_ced and ep.activo) then
    return jsonb_build_object('cedula', v_ced, 'accion', 'ya_tenia_proveedor');
  end if;
  if exists (select 1 from public.fe_emisor_destino d where d.cedula = v_ced and d.vigente)
     or exists (select 1 from public.fe_emisor_gasto g where g.cedula = v_ced and g.vigente)
     or exists (select 1 from public.fe_emisor_servicio s where s.cedula = v_ced and s.vigente) then
    return jsonb_build_object('cedula', v_ced, 'accion', 'ya_tenia_destino');
  end if;
  if p_modo = 'auto' and public._emisor_decidido_a_mano(v_ced) then
    return jsonb_build_object('cedula', v_ced, 'accion', 'decidido_a_mano');
  end if;
  select k.emisor_nombre, k.emisor_nombre_comercial, k.emisor_tipo_id into c
    from public.fe_comprobantes k
   where k.emisor_cedula = v_ced
   order by k.fecha_emision desc nulls last, k.clave desc
   limit 1;
  if not found then
    raise exception 'No hay facturas de ese emisor' using errcode = '22023';
  end if;
  if p_modo = 'auto' then
    v_nc := public._proveedor_norm(c.emisor_nombre_comercial);
    v_nr := public._proveedor_norm(c.emisor_nombre);
    select coalesce(array_agg(s.id order by s.id), '{}') into v_ids
      from public.suppliers s
     where s.is_active and s.cedula is null
       and (public._proveedor_norm(s.name) in (v_nc, v_nr)
            or exists (select 1 from unnest(coalesce(s.aliases, '{}')) a where public._proveedor_norm(a) in (v_nc, v_nr)));
    if cardinality(v_ids) > 1 then
      return jsonb_build_object('cedula', v_ced, 'accion', 'ambiguo', 'candidatos', cardinality(v_ids));
    end if;
    if cardinality(v_ids) = 1 then
      perform set_config('satori.proveedor_231', 'si', true);
      update public.suppliers s
         set cedula = v_ced, cedula_origen = 'fe_nombre',
             cedula_tipo = case when c.emisor_tipo_id ~ '^[0-9]{2}$' then c.emisor_tipo_id end,
             razon_social = coalesce(s.razon_social, left(nullif(btrim(c.emisor_nombre), ''), 200))
       where s.id = v_ids[1];
      perform set_config('satori.proveedor_231', '', true);
      return jsonb_build_object('cedula', v_ced, 'accion', 'vinculado_por_nombre', 'supplier_id', v_ids[1]);
    end if;
  end if;
  v_nom := left(coalesce(nullif(btrim(c.emisor_nombre_comercial), ''), nullif(btrim(c.emisor_nombre), ''), 'Emisor ' || v_ced), 200);
  perform set_config('satori.proveedor_231', 'si', true);
  insert into public.suppliers (name, is_active, cedula, cedula_tipo, razon_social, cedula_origen)
  values (v_nom, true, v_ced, case when c.emisor_tipo_id ~ '^[0-9]{2}$' then c.emisor_tipo_id end,
          left(nullif(btrim(c.emisor_nombre), ''), 200), 'fe_alta')
  returning id into v_id;
  perform set_config('satori.proveedor_231', '', true);
  return jsonb_build_object('cedula', v_ced, 'accion', 'alta', 'supplier_id', v_id);
exception when others then
  perform set_config('satori.proveedor_231', '', true);
  raise;
end
$$;

-- ── 9. FE nueva → emisor resuelto (solo con el interruptor encendido; nunca frena la ingesta) ────────────────
create function public._fe_comprobante_proveedor_auto()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce((select a.proveedor_alta_auto from public.fe_ajustes a where a.id), false) then
    return null;
  end if;
  if new.estado_parseo <> 'ok' or new.fecha_emision is null or new.fecha_emision < public.fe_corte_historico() then
    return null;
  end if;
  begin
    perform public._proveedor_resolver_emisor(new.emisor_cedula, 'auto');
  exception when others then
    raise warning '231: el emisor de la FE % quedó sin resolver (%): queda en la lista de pendientes', new.id, sqlstate;
  end;
  return null;
end
$$;
create trigger trg_fe_comprobante_proveedor_auto after insert on public.fe_comprobantes
  for each row when (new.emisor_cedula is not null) execute function public._fe_comprobante_proveedor_auto();

-- ── 10. RPC ──────────────────────────────────────────────────────────────────────────────────────────────────
create function public.proveedor_alta_desde_fe(p_cedula text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r jsonb;
begin
  if public._fe_rol_compras() is distinct from 'owner' then
    raise exception 'Dar de alta un proveedor desde la factura lo hace el dueño' using errcode = '42501';
  end if;
  r := public._proveedor_resolver_emisor(p_cedula, 'alta');
  if r ->> 'accion' = 'ya_tenia_proveedor' then
    raise exception 'YA_VINCULADO: ese emisor ya tiene proveedor' using errcode = '22023';
  end if;
  if r ->> 'accion' = 'ya_tenia_destino' then
    raise exception 'YA_CON_DESTINO: ese emisor ya está marcado (gasto, servicio o «no es proveedor»)' using errcode = '22023';
  end if;
  return r;
end
$$;

create function public.fe_emisor_no_es_proveedor(p_cedula text, p_nota text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol  text := public._fe_rol_compras();
  v_ced  text := public._cedula_norm(p_cedula);
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_id   uuid;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Marcar un emisor lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if v_ced is null or v_ced !~ '^[0-9A-Z]{9,20}$' then
    raise exception 'Cédula inválida' using errcode = '22023';
  end if;
  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then
    raise exception 'Escribí por qué no es proveedor (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('proveedor-231:' || v_ced, 231));
  if not exists (select 1 from public.fe_comprobantes k where k.emisor_cedula = v_ced) then
    raise exception 'No hay facturas de ese emisor' using errcode = '22023';
  end if;
  if exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = v_ced and ep.activo) then
    raise exception 'YA_VINCULADO: ese emisor tiene proveedor; desvinculalo primero' using errcode = '22023';
  end if;
  if exists (select 1 from public.fe_emisor_destino d where d.cedula = v_ced and d.vigente) then
    return jsonb_build_object('cedula', v_ced, 'accion', 'ya_estaba');
  end if;
  insert into public.fe_emisor_destino (cedula, destino, nota, por, rol)
  values (v_ced, 'no_proveedor', v_nota, auth.uid(), v_rol)
  returning id into v_id;
  return jsonb_build_object('cedula', v_ced, 'accion', 'marcado', 'id', v_id);
end
$$;

create function public.fe_emisor_destino_quitar(p_cedula text, p_nota text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol  text := public._fe_rol_compras();
  v_ced  text := public._cedula_norm(p_cedula);
  v_nota text := nullif(btrim(coalesce(p_nota, '')), '');
  v_n    integer;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Quitar la marca lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if v_nota is null or length(v_nota) < 3 or length(v_nota) > 500 then
    raise exception 'Escribí por qué se quita (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  update public.fe_emisor_destino d
     set vigente = false, reemplazada_por = auth.uid(), reemplazada_en = now(), nota_baja = v_nota
   where d.cedula = v_ced and d.vigente;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'Ese emisor no estaba marcado' using errcode = '22023';
  end if;
  return jsonb_build_object('cedula', v_ced, 'accion', 'quitado');
end
$$;

-- Emisores desde el corte sin proveedor ni destino. Owner y contador: todos (o un local); manager: solo su local.
-- `sugerencia`: lo que haría el modo «auto» (un proveedor con el mismo nombre · alta · ambiguo).
create function public.fe_emisores_sin_destino(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';
  end if;
  return coalesce((
    with fe as (
      select k.emisor_cedula as cedula, count(*) as n_fe, max(k.fecha_emision) as ultima,
             (array_agg(k.emisor_nombre_comercial order by k.fecha_emision desc nulls last, k.clave desc))[1] as nc,
             (array_agg(k.emisor_nombre order by k.fecha_emision desc nulls last, k.clave desc))[1] as nr
        from public.fe_comprobantes k
       where k.emisor_cedula is not null and k.estado_parseo = 'ok'
         and k.fecha_emision >= public.fe_corte_historico()
         and (p_local is null or k.location_id = p_local)
       group by k.emisor_cedula),
    sin as (
      select fe.* from fe
       where not exists (select 1 from public.fe_emisor_proveedor ep where ep.cedula = fe.cedula and ep.activo)
         and not exists (select 1 from public.fe_emisor_destino d where d.cedula = fe.cedula and d.vigente)
         and not exists (select 1 from public.fe_emisor_gasto g where g.cedula = fe.cedula and g.vigente)
         and not exists (select 1 from public.fe_emisor_servicio s where s.cedula = fe.cedula and s.vigente)),
    -- proveedores activos sin cédula, con su nombre y alias normalizados UNA vez (P2)
    cand as materialized (
      select s.id, public._proveedor_norm(s.name) as n from public.suppliers s where s.is_active and s.cedula is null
      union
      select s.id, public._proveedor_norm(a) from public.suppliers s, unnest(coalesce(s.aliases, '{}')) a
       where s.is_active and s.cedula is null),
    sinn as materialized (select sin.*, public._proveedor_norm(sin.nc) as nnc, public._proveedor_norm(sin.nr) as nnr,
                                 public._emisor_decidido_a_mano(sin.cedula) as a_mano from sin),
    m as (
      select sinn.*, coalesce((select array_agg(distinct c.id order by c.id) from cand c
                                where c.n is not null and c.n in (sinn.nnc, sinn.nnr)), '{}') as ids
        from sinn)
    select jsonb_agg(jsonb_build_object(
             'cedula', m.cedula, 'nombre', coalesce(nullif(btrim(m.nc), ''), m.nr), 'razon_social', m.nr,
             'n_fe', m.n_fe, 'ultima', m.ultima,
             'sugerencia', case when m.a_mano then 'a_mano' else case cardinality(m.ids) when 0 then 'alta' when 1 then 'mismo_nombre' else 'ambiguo' end end,
             'sugerido_supplier_id', case when not m.a_mano and cardinality(m.ids) = 1 then m.ids[1] end)
           order by m.n_fe desc, m.cedula)
      from m), '[]'::jsonb);
end
$$;

-- Emisores marcados «no es proveedor» (vigentes), para deshacer desde la tarjeta. Owner y contador.
create function public.fe_emisores_no_proveedor()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo ven el dueño y el contador' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'cedula', d.cedula, 'nota', d.nota, 'rol', d.rol, 'en', d.en,
             'nombre', (select coalesce(nullif(btrim(k.emisor_nombre_comercial), ''), k.emisor_nombre) from public.fe_comprobantes k
                         where k.emisor_cedula = d.cedula order by k.fecha_emision desc nulls last, k.clave desc limit 1))
           order by d.en desc, d.cedula)
      from public.fe_emisor_destino d where d.vigente and d.destino = 'no_proveedor'), '[]'::jsonb);
end
$$;

-- El dueño resuelve de una vez los emisores sin proveedor ni destino (desde el corte). aplicar = false: solo cuenta.
create function public.fe_emisores_resolver(p_aplicar boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e   jsonb;
  r   jsonb;
  v_lista jsonb;
  v_res jsonb := '{}'::jsonb;
  k   text;
begin
  if public._fe_rol_compras() is distinct from 'owner' then
    raise exception 'Resolver los emisores lo hace el dueño' using errcode = '42501';
  end if;
  v_lista := public.fe_emisores_sin_destino(null);
  for e in select x from jsonb_array_elements(v_lista) x loop
    if p_aplicar then
      r := public._proveedor_resolver_emisor(e ->> 'cedula', 'auto');
      k := r ->> 'accion';
    else
      k := case e ->> 'sugerencia' when 'alta' then 'alta' when 'mismo_nombre' then 'vinculado_por_nombre'
                                    when 'a_mano' then 'decidido_a_mano' else 'ambiguo' end;
    end if;
    v_res := v_res || jsonb_build_object(k, coalesce((v_res ->> k)::int, 0) + 1);
  end loop;
  return jsonb_build_object('aplicado', p_aplicar, 'resultado', v_res,
                            'quedan_sin_destino', case when p_aplicar then jsonb_array_length(public.fe_emisores_sin_destino(null))
                                                       else jsonb_array_length(v_lista) end);
end
$$;

-- Candidatos a duplicado entre proveedores ACTIVOS (para que decida el dueño; no fusiona nada).
create function public.proveedores_duplicados()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if public._fe_rol_compras() is distinct from 'owner' then
    raise exception 'Lo ve el dueño' using errcode = '42501';
  end if;
  return coalesce((
    with s as (select x.id, x.name, x.cedula, public._proveedor_norm(x.name) as n from public.suppliers x where x.is_active),
    p as (
      select a.id as a_id, b.id as b_id, 'misma_cedula' as motivo from s a join s b on a.id < b.id and a.cedula = b.cedula
      union all
      select a.id, b.id, 'mismo_nombre' from s a join s b on a.id < b.id and a.n = b.n
      union all
      select a.id, b.id, 'nombre_contenido' from s a join s b on a.id < b.id and a.n <> b.n
       where length(a.n) >= 5 and length(b.n) >= 5 and (strpos(a.n, b.n) > 0 or strpos(b.n, a.n) > 0)),
    ids as (select a_id as id from p union select b_id from p),
    mv as (select i.id, count(m.id) as movs, count(m.id) filter (where m.status = 'pendiente') as pend
             from ids i left join public.cash_movements m on m.supplier_id = i.id group by i.id),
    cr as (select i.id, count(c.id) as creditos from ids i left join public.supplier_credits c on c.supplier_id = i.id group by i.id)
    select jsonb_agg(jsonb_build_object(
             'motivo', p.motivo, 'a', p.a_id, 'b', p.b_id,
             'a_nombre', sa.name, 'b_nombre', sb.name, 'a_cedula', sa.cedula, 'b_cedula', sb.cedula,
             'a_movimientos', ma.movs, 'b_movimientos', mb.movs, 'a_pendientes', ma.pend, 'b_pendientes', mb.pend,
             'creditos', ca.creditos + cb.creditos)
           order by p.motivo, p.a_id, p.b_id)
      from p join s sa on sa.id = p.a_id join s sb on sb.id = p.b_id join mv ma on ma.id = p.a_id join mv mb on mb.id = p.b_id
             join cr ca on ca.id = p.a_id join cr cb on cb.id = p.b_id), '[]'::jsonb);
end
$$;

-- ── 11. Permisos ─────────────────────────────────────────────────────────────────────────────────────────────
revoke all on function public._cedula_norm(text), public._proveedor_norm(text), public._proveedor_rol(),
                       public._suppliers_cedula(), public._suppliers_vinculo_derivado(), public._fe_emisor_proveedor_a_supplier(),
                       public._proveedor_resolver_emisor(text, text), public._fe_comprobante_proveedor_auto(),
                       public._fe_emisor_destino_inmutable(), public._emisor_decidido_a_mano(text), public.fe_emisores_no_proveedor(),
                       public.proveedor_alta_desde_fe(text), public.fe_emisor_no_es_proveedor(text, text),
                       public.fe_emisor_destino_quitar(text, text), public.fe_emisores_sin_destino(text),
                       public.fe_emisores_resolver(boolean), public.proveedores_duplicados()
  from public, anon, authenticated;
grant execute on function public.proveedor_alta_desde_fe(text), public.fe_emisor_no_es_proveedor(text, text),
                          public.fe_emisor_destino_quitar(text, text), public.fe_emisores_sin_destino(text),
                          public.fe_emisores_resolver(boolean), public.proveedores_duplicados(), public.fe_emisores_no_proveedor()
  to authenticated;
