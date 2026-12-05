-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 225 · Compras: registro de saldos a favor de notas de crédito electrónicas (ítem 40, PR-A) ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Ítem 40 de PROMPT-CONTINUACION (B4 con B1 de G-020 parte 2). Decisiones del dueño: D-B1 sí · D-B2 pide confirmación ·
-- D-B4 NO entre locales · D-B5 no (el manager sigue viendo montos de NC; nada de esto los esconde) · D-C1 ratificada ·
-- D-40-1 nada antes del corte FE (2026-11-01 00:00 CR) · D-40-2 el saldo se ve en los PENDIENTES de cada proveedor y
-- resta de lo que se le debe al pagar (sin pantalla aparte para el personal; owner y contador lo siguen viendo en el
-- cruce). D-40-3 (NC física provisoria desde la Bandeja) va en el PR-B.
--
-- Idea: el registro de saldos a favor de Caja YA existe (053/054: `supplier_credits` + `credit_applications`, con
-- residual por factura, reparto FIFO, comprobante y reposición al borrar). Un segundo libro aparte (el `fe_saldo_movs` de
-- G-020) obligaría a Caja a restar dos cosas en cada pendiente. Acá el saldo de una NC electrónica ENTRA a ese mismo
-- registro como un crédito más, marcado con su nota, su factura, su local y la fecha real del pago:
--   1. `supplier_credits` + columnas: `location_id` (D-B4), `fe_nota_id` / `fe_factura_id` (una fila viva por nota y
--      factura: idempotente), `fe_origen` (nc_posterior · dif_pago), `fe_pago_movimiento_id` / `fe_pago_en` (la fecha
--      del pago queda guardada: resuelve que `_fe_notas` no la trae), `fe_rol`, y `cerrado_*` (descontado · devolvio ·
--      revertir: un crédito cerrado vale 0 y no se aplica).
--   2. `fe_saldo_bitacora`: abrir / cerrar / reabrir, con quién, rol, cuándo y por qué. Solo inserción.
--   3. Guardas en la base (triggers, sin tocar `apply_supplier_credit`): un crédito con local NO se aplica a un pago de
--      otro local (D-B4); un crédito cerrado no se aplica; un crédito de NC electrónica no se borra (se cierra).
--   4. `_caja_fecha_pago(mov)`: la fecha real del pago. En prod `approved_at` está vacío en TODOS los egresos de
--      mercadería (medido el 5-dic: 0 de 1 093): se toma el primer cambio a «aprobado» de `movement_edits` y, si el
--      pago nació aprobado, su `created_at`.
--   5. `_fe_saldos_detectar(local)`: lo que el cruce dice que el proveedor debe y todavía no está en Caja. UNA llamada a
--      `fe_conciliacion` con la ventana desde el corte (D-40-1; antes `fe_saldos_a_favor` pedía 400 días). Por nota:
--      · NC recibida DESPUÉS del pago (fecha real) → «nc_posterior» por el monto de la nota.
--      · NC recibida ANTES del pago y el pago (de UNA sola factura) fue más que el esperado → «dif_pago» por la
--        diferencia, con tope en esas notas (G-020 hallazgo 308; D-B2: lo confirma una persona).
--      · «¿Qué corrige?» sin decidir (por_decidir / excede) → se lista pero no se abre (antes ya sumaba al saldo).
--      · ya descontada, informativa o que sustituye → no aparece.
--   6. `fe_saldos_registro(local)` (owner y contador): lo detectado + lo que ya está en Caja con su saldo y lo aplicado.
--   7. `fe_saldo_abrir` (pasar a Caja; la confirmación de D-B2), `fe_saldo_cerrar` (ya lo descontaron · devolvió la
--      plata · deshacer) y `fe_saldo_reabrir` (deshace un cierre). Owner y contador; el resto 42501.
--   8. `fe_nota_decidir` (212) con guarda md5: «unir» a mano exige el MISMO emisor y el MISMO local (hallazgo 276,
--      invariante I9). El resto del cuerpo queda letra por letra.
--   Ronda 3 (auditor, hallazgos 344 y 345):
--   9. (344) UN crédito vivo por nota, sin importar la factura: índice único parcial por `fe_nota_id` y, como una
--      diferencia de pago junta varias notas, `fe_notas` guarda TODAS sus notas (un trigger impide que una nota esté en
--      dos créditos vivos). `fe_nota_decidir` (unir, sin factura, efecto, descontado) y `fe_nota_deshacer` frenan si la
--      nota tiene un crédito vivo (abierto o cerrado sin deshacer): primero se deshace el saldo.
--  10. (345) Si el pago enlazado se borra (FK on delete set null), deja de estar aprobado o cambia de monto, proveedor,
--      local o moneda, el crédito queda «a revisar» (`revisar_en`/`revisar_motivo`) y no se aplica hasta que owner o
--      contador lo confirme (`fe_saldo_confirmar`). El trigger sobre `cash_movements` es AFTER UPDATE y SOLO escribe
--      `supplier_credits` (I5); el borrado se detecta en `supplier_credits` (el SET NULL de la FK es un UPDATE ahí).
--   Ronda 4 (verificador independiente):
--  12. (H1) Al APLICAR, la base vuelve a armar el saldo con el cruce (`_fe_saldo_vigente`): la nota sigue unida a esa
--      factura, la factura sigue pagada por ese pago, el local es el mismo y nada está excluido o reclasificado. Si no,
--      no se aplica. Además, lo que cambia el vínculo por fuera de Caja (reclasificar, foto del pago, cruce a mano,
--      pagos agrupados) deja el crédito «a revisar» (`vinculo_cambio`): triggers que SOLO escriben `supplier_credits`.
--      «Sigue valiendo» vuelve a armar el saldo antes de confirmar.
--  14. Ronda 5 (V22/V20): al aplicar y al confirmar, el saldo nunca supera la diferencia real recalculada en ese momento
--      (una ND posterior o un pago que baja la achican): si bajó, no se aplica y queda «a revisar» con el monto real a la
--      vista; si subió, no se agranda solo. Una nota NUEVA que apunta a la factura (fe_referencias) o una decisión de
--      nota sobre ella (fe_nota_decisiones) también la deja «a revisar».
--  13. (H2) «Pasar a Caja» toma el candado de TODAS las notas de la factura ANTES de calcular. (H3) `approved_at`
--      también deja el crédito a revisar. (H4) si el saldo ya se usó en Caja, el aviso dice qué hacer de verdad.
-- NO toca: `fe_conciliacion`, `_fe_notas`, `fe_saldos_a_favor` (queda sin uso en la app; se puede
-- borrar en otro PR), `apply_supplier_credit`, `create_supplier_credit`, `delete_supplier_credit`, `cash_movements`,
-- pagos, `fe_pago_grupos`, la Bandeja ni sagrados. No crea ni cambia ningún movimiento de caja: aplicar el saldo sigue
-- siendo «💳 Aplicar crédito» en Caja → Pendientes (gerencia), que no cambia `amount_crc`.
-- Vuelta atrás: scripts/sql/225_rollback.sql. Pruebas y medición: scripts/sql/225_pruebas.py. PASE:
-- docs/pases/PASE-225-saldos-registro.md.

-- ── 0. Guarda: lo que se usa tiene que ser lo de prod (md5 leído en PROD en solo lectura el 5-dic, ledger 224) ────
do $guarda225$
begin
  if to_regprocedure('public._fe_notas(text,date)') is null or to_regprocedure('public.fe_corte_historico()') is null
     or to_regprocedure('public._fe211_puede_local(text)') is null or to_regclass('public.credit_applications') is null
     or to_regclass('public.movement_edits') is null then
    raise exception '225: falta la 212, la 209, la 211, la 053 o movement_edits: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'supplier_credits' and column_name = 'fe_nota_id')
     or to_regprocedure('public.fe_saldos_registro(text)') is not null then
    raise exception '225: algo de la 225 ya existe (¿corrió dos veces?): se para sin tocar nada';
  end if;
  -- se lee el JSON de fe_conciliacion (claves de la 212/216) y se confía en que apply_supplier_credit inserte en
  -- credit_applications con el crédito bloqueado (053/069): si cambiaron, se para
  -- LISTA de cuerpos aceptados (se lee el JSON, no se reemplaza): el de la 216. El cruce «exacta» (#459, renumerado a
  -- 226) va DESPUÉS de la 225 y no toca fe_conciliacion. Si algún día otra migración la reemplaza ANTES de la 225, se
  -- suma su md5 acá y se corre otra vez la batería (las claves del JSON que lee la 225 no pueden cambiar).
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_conciliacion(text,integer)'::regprocedure)
     not in ('1d361f8a4ca16ba4135749c265276678' /* 216 */) then
    raise exception '225: public.fe_conciliacion no es la de la 216 (md5 distinto): se para sin tocar nada';
  end if;
  -- fe_nota_decidir se REEMPLAZA (hallazgo 276): tiene que ser el cuerpo de la 212 (leído en prod el 5-dic, ledger 224)
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_nota_decidir(uuid,text,uuid,text,text,boolean)'::regprocedure) is distinct from '14b46630b6e197f18fe600d14cc71028' then
    raise exception '225: public.fe_nota_decidir no es la de la 212 (md5 distinto): se para sin tocar nada';
  end if;
  -- ronda 3 (344): fe_nota_deshacer también se REEMPLAZA: tiene que ser el cuerpo de la 212
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.fe_nota_deshacer(uuid,text)'::regprocedure) is distinct from 'b94096cd04f9db5faa897214e405f8f8' then
    raise exception '225: public.fe_nota_deshacer no es la de la 212 (md5 distinto): se para sin tocar nada';
  end if;
  if (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p
       where p.oid = 'public.apply_supplier_credit(uuid,uuid,numeric,uuid)'::regprocedure) is distinct from 'f3117871aba9577a2911c88cbd65c700' then
    raise exception '225: public.apply_supplier_credit no es la de la 069 (md5 distinto): se para sin tocar nada';
  end if;
end
$guarda225$;

-- ── 1. supplier_credits: el saldo de una NC electrónica es un crédito más del proveedor ───────────────────────────
alter table public.supplier_credits
  add column location_id            text        references public.locations (id),
  add column fe_nota_id             uuid        references public.fe_comprobantes (id),
  add column fe_factura_id          uuid        references public.fe_comprobantes (id),
  add column fe_notas               uuid[],
  add column fe_origen              text,
  add column fe_pago_movimiento_id  uuid        references public.cash_movements (id) on delete set null,
  add column fe_pago_en             timestamptz,
  add column fe_rol                 text,
  add column cerrado_en             timestamptz,
  add column cerrado_por            uuid        references public.profiles (id),
  add column cerrado_motivo         text,
  add column cerrado_nota           text,
  add column revisar_en             timestamptz,
  add column revisar_motivo         text,
  add constraint supplier_credits_fe_chk check (
    (fe_nota_id is null and fe_factura_id is null and fe_origen is null and fe_notas is null)
    or (fe_nota_id is not null and fe_factura_id is not null and location_id is not null and fe_origen is not null
        and currency = 'CRC' and amount_crc > 0 and fe_notas is not null and fe_nota_id = any (fe_notas)
        and array_position(fe_notas, null) is null)),
  -- aparte A PROPÓSITO: el PR-B (NC física provisoria, D-40-3) suma su origen cambiando SOLO esta restricción
  add constraint supplier_credits_fe_origen_chk check (fe_origen is null or fe_origen in ('nc_posterior', 'dif_pago')),
  add constraint supplier_credits_cerrado_chk check (
    (cerrado_en is null and cerrado_motivo is null and cerrado_por is null and cerrado_nota is null)
    or (cerrado_en is not null and cerrado_motivo in ('descontado', 'devolvio', 'revertir')
        and length(btrim(coalesce(cerrado_nota, ''))) between 3 and 500)),
  -- ronda 3 (345): «a revisar» = el pago enlazado se borró o cambió; no se aplica hasta que owner o contador confirme
  add constraint supplier_credits_revisar_chk check (
    (revisar_en is null and revisar_motivo is null)
    or (revisar_en is not null and revisar_motivo in ('pago_borrado', 'pago_cambio', 'vinculo_cambio')));
comment on column public.supplier_credits.fe_notas is
  'Mig 225 ronda 3 (344). TODAS las notas que forman el saldo (una en nc_posterior; las anteriores al pago en dif_pago). Una nota está como mucho en UN crédito vivo (no revertido).';
comment on column public.supplier_credits.revisar_en is
  'Mig 225 ronda 3 (345). El pago enlazado se borró o cambió (estado, monto, proveedor, local o moneda) después de abrir el saldo: no se aplica hasta que owner o contador lo confirme (fe_saldo_confirmar).';
comment on column public.supplier_credits.location_id is
  'Mig 225 (D-B4). Local del saldo: no se aplica a un pago de otro local (trigger en credit_applications). null = crédito cargado a mano antes de la 225 (como siempre).';
comment on column public.supplier_credits.fe_pago_en is
  'Mig 225. Fecha real del pago de la factura cuando se abrió el saldo (_caja_fecha_pago): la NC posterior se mide contra esta fecha.';
comment on column public.supplier_credits.cerrado_motivo is
  'Mig 225. descontado (el proveedor lo rebajó) · devolvio (devolvió la plata: el ingreso se registra en Caja como siempre) · revertir (no correspondía; la nota vuelve a la lista del cruce). Cerrado = saldo 0, no se aplica.';
-- ronda 3 (344): una fila VIVA por NOTA, sin importar la factura (re-unir la nota a otra factura no abre otro crédito);
-- una revertida deja abrir de nuevo. Las otras notas de una diferencia de pago (fe_notas) las cuida el trigger de abajo.
create unique index supplier_credits_fe_nota_un on public.supplier_credits (fe_nota_id)
  where fe_nota_id is not null and cerrado_motivo is distinct from 'revertir';
-- ronda 2 (V2 / I7): una sola diferencia de pago viva por factura, también en la base
create unique index supplier_credits_fe_dif_un on public.supplier_credits (fe_factura_id)
  where fe_origen = 'dif_pago' and cerrado_motivo is distinct from 'revertir';
create index supplier_credits_location_idx on public.supplier_credits (location_id) where location_id is not null;
create index supplier_credits_fe_pago_idx on public.supplier_credits (fe_pago_movimiento_id) where fe_pago_movimiento_id is not null;

-- ── 2. Bitácora (solo inserción; la escriben SOLO las funciones de abajo) ───────────────────────────────────────────
create table public.fe_saldo_bitacora (
  id          uuid        primary key default gen_random_uuid(),
  credito_id  uuid        not null references public.supplier_credits (id),
  accion      text        not null check (accion in ('abrir', 'cerrar', 'reabrir', 'confirmar')),
  motivo      text        check (motivo is null or motivo in ('nc_posterior', 'dif_pago', 'descontado', 'devolvio', 'revertir',
                                                            'pago_borrado', 'pago_cambio', 'vinculo_cambio')),
  monto       numeric(12,2),
  texto       text        check (texto is null or length(btrim(texto)) between 3 and 500),
  por         uuid        not null references public.profiles (id),
  rol         text        not null,
  en          timestamptz not null default now()
);
create index fe_saldo_bitacora_credito_idx on public.fe_saldo_bitacora (credito_id, en);
alter table public.fe_saldo_bitacora enable row level security;
create policy fe_saldo_bitacora_select on public.fe_saldo_bitacora for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador'));
revoke all on table public.fe_saldo_bitacora from public, anon, authenticated;
grant select on table public.fe_saldo_bitacora to authenticated;
create function public._fe_saldo_bitacora_inmutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  raise exception 'fe_saldo_bitacora: la bitácora no se cambia ni se borra' using errcode = '42501';
end;
$function$;
create trigger trg_fe_saldo_bitacora_inmutable before update or delete on public.fe_saldo_bitacora
  for each row execute function public._fe_saldo_bitacora_inmutable();

-- ── 3. Guardas de Caja (sin tocar apply_supplier_credit ni delete_supplier_credit) ────────────────────────────────
-- Al aplicar: crédito cerrado → no; crédito con local y pago de otro local → no (D-B4). La aplicación de la 053 ya exige
-- mismo proveedor y tope; esto corre dentro de la misma transacción (el crédito ya está bloqueado «for update»).
create function public._credito_aplicar_guarda()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  c record;
  v_loc text;
  v_vig text;
begin
  select s.location_id, s.cerrado_en, s.revisar_en, s.fe_nota_id into c from public.supplier_credits s where s.id = new.credit_id;
  if c.cerrado_en is not null then
    raise exception 'Ese saldo a favor ya está cerrado: no se puede aplicar' using errcode = '22023';
  end if;
  -- ronda 3 (345): el pago de la factura se borró o cambió después de abrir el saldo
  if c.revisar_en is not null then
    raise exception 'Ese saldo a favor está a revisar (el pago de la factura cambió o se borró): lo confirma el dueño o el contador en «🔗 Cruce de compras»' using errcode = '22023';
  end if;
  if c.location_id is not null then
    select m.location_id into v_loc from public.cash_movements m where m.id = new.applied_to_movement_id;
    if v_loc is distinct from c.location_id then
      raise exception 'Ese saldo a favor es de otro local: no se aplica entre locales' using errcode = '22023';
    end if;
  end if;
  -- ronda 4 (H1): el saldo se vuelve a armar con el cruce: la nota sigue unida a esa factura, la factura sigue pagada
  -- por ese pago, mismo local, nada excluido. Si cambió por fuera de Caja (reclasificar, foto, cruce a mano, agrupado), no
  -- se aplica. (No se puede dejar marcado acá: el error deshace todo; lo marcan los triggers de cada tabla.)
  if c.fe_nota_id is not null then
    v_vig := public._fe_saldo_vigente(new.credit_id);
    if v_vig is not null then
      raise exception 'Ese saldo a favor está a revisar (%): lo confirma el dueño o el contador en «🔗 Cruce de compras»', v_vig using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;
revoke all on function public._credito_aplicar_guarda() from public, anon, authenticated;
create trigger trg_credito_aplicar_guarda before insert on public.credit_applications
  for each row execute function public._credito_aplicar_guarda();

create function public._credito_fe_no_borrar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
begin
  if old.fe_nota_id is not null then
    raise exception 'Un saldo de nota de crédito electrónica no se borra: se cierra desde «🔗 Cruce de compras»' using errcode = '42501';
  end if;
  return old;
end;
$function$;
create trigger trg_credito_fe_no_borrar before delete on public.supplier_credits
  for each row execute function public._credito_fe_no_borrar();

-- Ronda 3 (344): una nota está como mucho en UN crédito vivo. El índice único cubre `fe_nota_id`; esto cubre las otras
-- notas de una diferencia de pago (`fe_notas`). Las funciones toman el candado de cada nota antes de insertar.
create function public._credito_fe_una_por_nota()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if new.fe_nota_id is not null and new.cerrado_motivo is distinct from 'revertir'
     and exists (select 1 from public.supplier_credits s
                  where s.id <> new.id and s.fe_nota_id is not null and s.cerrado_motivo is distinct from 'revertir'
                    and s.fe_notas && new.fe_notas) then
    raise exception 'Esa nota ya tiene un saldo a favor en Caja: no se abre otro' using errcode = '23505';
  end if;
  -- (345) el SET NULL de la FK al borrar el pago es un UPDATE acá: el crédito queda «a revisar»
  -- (ronda 4: gana sobre «vinculo_cambio», que la cascada del borrado puede marcar antes por la foto)
  if tg_op = 'UPDATE' and old.fe_pago_movimiento_id is not null and new.fe_pago_movimiento_id is null
     and new.fe_nota_id is not null and new.revisar_motivo is distinct from 'pago_borrado' then
    new.revisar_en := coalesce(new.revisar_en, now());
    new.revisar_motivo := 'pago_borrado';
  end if;
  return new;
end;
$function$;
revoke all on function public._credito_fe_una_por_nota() from public, anon, authenticated;
create trigger trg_credito_fe_una_por_nota before insert or update on public.supplier_credits
  for each row execute function public._credito_fe_una_por_nota();

-- Ronda 3 (345): el pago enlazado deja de estar aprobado o cambia de monto, proveedor, local o moneda → el crédito queda
-- «a revisar». AFTER UPDATE y SOLO escribe supplier_credits (I5: nada de esto cambia un pago). Convive con
-- `cash_movements_unif` (042; la 230 solo cambia el cuerpo de `unif_on_cash_movement`, no el trigger): son triggers
-- distintos, no comparten tablas y el orden entre ellos no importa.
create function public._caja_pago_fe_revisar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  update public.supplier_credits s set revisar_en = now(), revisar_motivo = 'pago_cambio'
   where s.fe_pago_movimiento_id = new.id and s.fe_nota_id is not null and s.revisar_en is null
     and s.cerrado_motivo is distinct from 'revertir';
  return null;
end;
$function$;
revoke all on function public._caja_pago_fe_revisar() from public, anon, authenticated;
create trigger trg_caja_pago_fe_revisar after update on public.cash_movements
  for each row
  when (old.status is distinct from new.status or old.amount_crc is distinct from new.amount_crc
        or old.supplier_id is distinct from new.supplier_id or old.location_id is distinct from new.location_id
        or old.approved_at is distinct from new.approved_at
        or old.currency is distinct from new.currency)
  execute function public._caja_pago_fe_revisar();

-- Ronda 4 (H1): lo que cambia el vínculo nota ↔ factura ↔ pago POR FUERA de Caja deja el crédito «a revisar»
-- (`vinculo_cambio`). SOLO escribe `supplier_credits`. Es aviso: la que manda es la revalidación al aplicar.
create function public._fe_saldo_marcar(p_facturas uuid[], p_notas uuid[], p_movs uuid[], p_claves text[])
returns void
language sql
security definer
set search_path = public, pg_temp
as $function$
  update public.supplier_credits s set revisar_en = now(), revisar_motivo = 'vinculo_cambio'
   where s.fe_nota_id is not null and s.revisar_en is null and s.cerrado_motivo is distinct from 'revertir'
     and (s.fe_factura_id = any (coalesce(p_facturas, '{}')) or s.fe_notas && coalesce(p_notas, '{}')
          or s.fe_pago_movimiento_id = any (coalesce(p_movs, '{}'))
          or exists (select 1 from public.fe_comprobantes f where f.id = s.fe_factura_id
                      and (f.clave = any (coalesce(p_claves, '{}')) or f.consecutivo = any (coalesce(p_claves, '{}')))));
$function$;
revoke all on function public._fe_saldo_marcar(uuid[], uuid[], uuid[], text[]) from public, anon, authenticated;
create function public._fe_saldo_vinculo_cambio()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  if tg_table_name = 'fe_clasificaciones' then          -- fe_reclasificar (otra empresa, personal, otro local, normal)
    perform public._fe_saldo_marcar(array[new.comprobante_id], array[new.comprobante_id], null, null);
  elsif tg_table_name = 'fe_cruces' then                -- fe_cruce_resolver / fe_cruce_deshacer
    perform public._fe_saldo_marcar(array[new.comprobante_id], null, null, null);
  elsif tg_table_name = 'fe_pago_grupos' then           -- fe_pago_grupo_confirmar / _deshacer
    perform public._fe_saldo_marcar(array[coalesce(new.comprobante_id, old.comprobante_id), old.comprobante_id],
                                    null, array[coalesce(new.cash_movement_id, old.cash_movement_id), old.cash_movement_id], null);
  elsif tg_table_name = 'fe_referencias' then           -- ronda 5: llega una nota (ND o NC) que apunta a la factura
    perform public._fe_saldo_marcar(null, null, null, array[btrim(new.numero)]);
  elsif tg_table_name = 'fe_nota_decisiones' then       -- ronda 5: una nota (p. ej. una ND) se une a mano a la factura
    perform public._fe_saldo_marcar(array[new.factura_id], null, null, null);
  elsif tg_table_name = 'documents' then                -- la foto: unir, desunir, cambiar de clave o de estado (hasta un cajero)
    perform public._fe_saldo_marcar(null, null,
      array[case when tg_op <> 'INSERT' then old.linked_movement_id end, case when tg_op <> 'DELETE' then new.linked_movement_id end],
      array[case when tg_op <> 'INSERT' then old.clave_fe end, case when tg_op <> 'DELETE' then new.clave_fe end]);
  end if;
  return null;
end;
$function$;
revoke all on function public._fe_saldo_vinculo_cambio() from public, anon, authenticated;
create trigger trg_fe_saldo_vinculo_clasif after insert or update on public.fe_clasificaciones
  for each row execute function public._fe_saldo_vinculo_cambio();
create trigger trg_fe_saldo_vinculo_cruce after insert or update on public.fe_cruces
  for each row execute function public._fe_saldo_vinculo_cambio();
create trigger trg_fe_saldo_vinculo_grupo after insert or update or delete on public.fe_pago_grupos
  for each row execute function public._fe_saldo_vinculo_cambio();
create trigger trg_fe_saldo_vinculo_ref after insert on public.fe_referencias
  for each row execute function public._fe_saldo_vinculo_cambio();
create trigger trg_fe_saldo_vinculo_dec after insert on public.fe_nota_decisiones
  for each row when (new.factura_id is not null) execute function public._fe_saldo_vinculo_cambio();
create trigger trg_fe_saldo_vinculo_foto after insert or delete on public.documents
  for each row execute function public._fe_saldo_vinculo_cambio();
create trigger trg_fe_saldo_vinculo_foto_upd after update on public.documents
  for each row
  when (old.linked_movement_id is distinct from new.linked_movement_id or old.estado is distinct from new.estado
        or old.clave_fe is distinct from new.clave_fe or old.raw_json is distinct from new.raw_json)
  execute function public._fe_saldo_vinculo_cambio();

-- ── 4. Fecha real de un pago de Caja ───────────────────────────────────────────────────────────────────────────────
-- Ronda 2 (verificador, V3): la ÚLTIMA entrada a «aprobado» (movement_edits, trigger cash_movements_audit_edit), que es
-- la vigente si hoy está aprobado (un pago aprobado, vuelto a pendiente y re-aprobado se pagó en la re-aprobación); si
-- nunca cambió de estado, approved_at y, si nació aprobado, su created_at. Un pago que hoy no está aprobado: null.
create function public._caja_fecha_pago(p_mov uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select case when m.status::text = 'aprobado' then
           coalesce((select max(e.edited_at) from public.movement_edits e
                      where e.movement_id = m.id and e.after ->> 'status' = 'aprobado'
                        and (e.before ->> 'status') is distinct from 'aprobado'),
                    m.approved_at, m.created_at)
         end
    from public.cash_movements m where m.id = p_mov;
$function$;
revoke all on function public._caja_fecha_pago(uuid) from public, anon, authenticated;

-- ── 5. Lo que el cruce dice que el proveedor debe y todavía no está en Caja ─────────────────────────────────────────
-- Interna: la llaman fe_saldos_registro y fe_saldo_abrir (definer, con la sesión de quien llama: fe_conciliacion valida
-- el rol). estado: por_abrir · falta_decidir · sin_proveedor · en_dolares · otro_local · pago_compartido.
create function public._fe_saldos_detectar(p_local text default null, p_con_caja boolean default false)
returns table (factura_id uuid, nota_id uuid, notas uuid[], location_id text, supplier_id uuid, emisor_nombre text,
               factura_consecutivo text, factura_clave_fin text, nota_clave_fin text, moneda text, monto numeric,
               origen text, estado text, pago_movimiento uuid, pago_en timestamptz, nota_recibido timestamptz)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
#variable_conflict use_column
declare
  v_corte timestamptz := public.fe_corte_historico();
  v_hoy   date := (now() at time zone 'America/Costa_Rica')::date;
  v_dias  integer;
  v_conc  jsonb;
begin
  -- D-40-1: nada antes del corte. La ventana del cruce arranca en el corte (antes: 400 días)
  v_dias := least(400, greatest(7, v_hoy - (v_corte at time zone 'America/Costa_Rica')::date + 1));
  v_conc := public.fe_conciliacion(p_local, v_dias);
  return query
  with
  fc as materialized (
    select (c ->> 'id')::uuid as fid, c ->> 'location_id' as el, (c ->> 'supplier_id')::uuid as sup,
           c ->> 'emisor_nombre' as emisor, c ->> 'consecutivo' as consec, c ->> 'clave_fin' as clave_fin,
           c ->> 'moneda' as moneda, coalesce((c ->> 'total')::numeric, 0) as total, coalesce((c ->> 'margen')::numeric, 0) as margen,
           (c ->> 'pago_movimiento')::uuid as mov, c -> 'notas' as notas
      from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
     where c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra')
       and c ->> 'pago_estado' = 'aprobado' and c ->> 'pago_movimiento' is not null
       and c ->> 'estado' not in ('excluida', 'rechazada_hacienda')
       and jsonb_array_length(coalesce(c -> 'notas', '[]'::jsonb)) > 0
  ),
  -- cuántas facturas cubre cada pago (la diferencia de pago solo se mide con UNA)
  nmov as (
    select (c ->> 'pago_movimiento')::uuid as mov, count(*) as n
      from jsonb_array_elements(coalesce(v_conc -> 'comprobantes', '[]'::jsonb)) c
     where c ->> 'pago_movimiento' is not null and c ->> 'tipo' in ('factura', 'tiquete', 'factura_compra')
     group by 1
  ),
  -- ronda 2 (verificador, D-40-1): las facturas que cubre el pago se cuentan TAMBIÉN fuera del cruce (anteriores al
  -- corte): cada foto unida al pago (con todas las facturas de la foto) y cada pago agrupado. Si son más de una, la
  -- diferencia no se mide sola.
  pago as (
    select fc.*, public._caja_fecha_pago(fc.mov) as pago_en, m.supplier_id as mov_sup, m.location_id as mov_loc,
           coalesce(m.amount_crc, 0) - coalesce((select sum(a.amount_applied) from public.credit_applications a
                                                  where a.applied_to_movement_id = m.id and not a.reversed), 0) as pagado,
           greatest(coalesce(nm.n, 0),
                    coalesce((select sum(greatest(1, case when jsonb_typeof(d.raw_json -> 'documentos') = 'array'
                                                         then jsonb_array_length(d.raw_json -> 'documentos') else 1 end))
                                from public.documents d where d.linked_movement_id = m.id), 0)
                    + coalesce((select count(*) from public.fe_pago_grupos g where g.cash_movement_id = m.id and g.vigente), 0)) as n_fact
      from fc join public.cash_movements m on m.id = fc.mov left join nmov nm on nm.mov = fc.mov
  ),
  nt as (
    select p.*, (n ->> 'id')::uuid as nid, n ->> 'tipo' as ntipo, coalesce((n ->> 'total')::numeric, 0) as nmonto,
           n ->> 'efecto' as efecto, coalesce((n ->> 'descontado')::boolean, false) as descontado,
           n ->> 'clave_fin' as nclave, (n ->> 'recibido_en')::timestamptz as nrec
      from pago p cross join jsonb_array_elements(p.notas) n
  ),
  -- notas de crédito que cuentan para un saldo (D-40-1: recibidas desde el corte; sin las ya descontadas)
  nc as (
    select nt.*, (nt.nrec > coalesce(nt.pago_en, '-infinity'::timestamptz)) as posterior
      from nt
     where nt.ntipo = 'nota_credito' and not nt.descontado and nt.nrec >= v_corte
       and nt.efecto in ('anula', 'devolucion', 'ajuste_precio', 'por_decidir', 'excede')
  ),
  -- antes del pago: diferencia entre lo pagado y lo esperado SIN las posteriores (las ND suben el esperado)
  ant as (
    select nc.fid, sum(nc.nmonto) as suma, (array_agg(nc.nid order by nc.nrec desc, nc.nid))[1] as ultima,
           array_agg(nc.nid order by nc.nrec, nc.nid) as ids, bool_or(nc.efecto in ('por_decidir', 'excede')) as sin_decidir,
           max(nc.nrec) as nrec, (array_agg(nc.nclave order by nc.nrec desc, nc.nid))[1] as nclave
      from nc where not nc.posterior group by nc.fid
  ),
  nd as (
    select nt.fid, sum(nt.nmonto) as suma from nt where nt.ntipo = 'nota_debito' group by nt.fid
  ),
  cand as (
    -- NC posterior al pago: una fila por nota
    select nc.fid, nc.nid, array[nc.nid] as ids, nc.nmonto as monto, 'nc_posterior'::text as origen,
           nc.efecto in ('por_decidir', 'excede') as sin_decidir, nc.nclave, nc.nrec
      from nc where nc.posterior
    union all
    -- NC anterior y pago de más (una sola factura en ese pago): una fila por factura, colgada de la última nota
    select p.fid, a.ultima, a.ids,
           least(a.suma, p.pagado - (p.total - a.suma + coalesce(d.suma, 0)))::numeric(12,2), 'dif_pago', a.sin_decidir, a.nclave, a.nrec
      from pago p join ant a on a.fid = p.fid left join nd d on d.fid = p.fid
     where p.pagado - (p.total - a.suma + coalesce(d.suma, 0)) > p.margen
       -- ronda 2 (verificador, V2 / I7): UNA diferencia de pago por factura. Si ya hay una en Caja (de cualquier nota,
       -- abierta o cerrada; una deshecha no cuenta), no se propone otra aunque cambien las notas (p. ej. una se
       -- marcó descontada después): la factura nunca abre más crédito que su diferencia real
       -- ronda 4: con p_con_caja (revalidar un saldo ya abierto) no se excluye lo que ya está en Caja
       and (p_con_caja or not exists (select 1 from public.supplier_credits s
                        where s.fe_factura_id = p.fid and s.fe_origen = 'dif_pago' and s.cerrado_motivo is distinct from 'revertir'))
  )
  select c.fid, c.nid, c.ids, p.el, coalesce(p.mov_sup, p.sup), p.emisor, p.consec, p.clave_fin, c.nclave, p.moneda,
         c.monto, c.origen,
         case when c.sin_decidir then 'falta_decidir'
              when p.moneda is distinct from 'CRC' then 'en_dolares'
              when coalesce(p.mov_sup, p.sup) is null then 'sin_proveedor'
              when p.mov_loc is distinct from p.el then 'otro_local'
              when c.origen = 'dif_pago' and p.n_fact <> 1 then 'pago_compartido'
              else 'por_abrir' end,
         p.mov, p.pago_en, c.nrec
    from cand c join pago p on p.fid = c.fid
   where c.monto > 0
     -- ya está en Caja (abierto, descontado o devuelto); una revertida vuelve a la lista. Ronda 3 (344): por NOTA, con
     -- cualquier factura y cualquiera de las notas de una diferencia (re-unir la nota a otra factura no abre otro)
     and (p_con_caja or not exists (select 1 from public.supplier_credits s
                      where s.fe_nota_id is not null and s.fe_notas && c.ids and s.cerrado_motivo is distinct from 'revertir'));
end;
$function$;
revoke all on function public._fe_saldos_detectar(text, boolean) from public, anon, authenticated;

-- Ronda 4 (H1): ¿el saldo ya abierto sigue armándose igual en el cruce? null = sí; si no, el porqué (para el aviso).
-- La nota (o las notas de la diferencia) sigue unida a ESA factura, la factura sigue pagada por ESE pago y aprobada,
-- el mismo local, el mismo origen, nada excluido, rechazado ni reclasificado, y el estado es «por_abrir».
-- LÍMITE: el cruce mira hasta 400 días; una factura más vieja no se revalida (como la guarda de agrupar de la 207/209).
create function public._fe_saldo_vigente(p_credito uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  c      record;
  v_real numeric;
begin
  select s.id, s.fe_nota_id, s.fe_notas, s.fe_factura_id, s.fe_origen, s.fe_pago_movimiento_id, s.location_id, s.amount_crc,
         coalesce(f.fecha_emision, f.recibido_en) as f_em
    into c
    from public.supplier_credits s left join public.fe_comprobantes f on f.id = s.fe_factura_id
   where s.id = p_credito;
  if not found or c.fe_nota_id is null then
    return null;
  end if;
  if c.fe_pago_movimiento_id is null then
    return 'el pago de la factura se borró';
  end if;
  if c.f_em < now() - interval '399 days' then
    return null;
  end if;
  select max(d.monto) into v_real from public._fe_saldos_detectar(c.location_id, true) d
                  where d.factura_id = c.fe_factura_id and d.origen = c.fe_origen and d.notas && c.fe_notas
                    and d.pago_movimiento = c.fe_pago_movimiento_id and d.location_id = c.location_id
                    and d.estado = 'por_abrir';
  if v_real is null then
    return 'la nota, la factura o su pago cambiaron';
  end if;
  -- ronda 5 (V22/V20): el saldo nunca supera la diferencia real de HOY (una ND posterior, un pago que bajó). Se compara
  -- con el monto TOTAL del crédito (lo aplicado + lo que queda): si ya se aplicó una parte, lo que queda no puede
  -- llevar el total por encima de lo real. Si la diferencia subió, el crédito no se agranda solo.
  if v_real < c.amount_crc then
    return 'la diferencia real hoy es ₡' || trim(to_char(v_real, 'FM999999990.##')) || ', menos que el saldo de ₡'
           || trim(to_char(c.amount_crc, 'FM999999990.##'));
  end if;
  return null;
end;
$function$;
revoke all on function public._fe_saldo_vigente(uuid) from public, anon, authenticated;

-- ── 6. Lectura para el cruce (owner y contador; el manager no ve saldos a favor, decisión del dueño 1-dic) ─────────
create function public.fe_saldos_registro(p_local text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := public._fe_rol_compras();
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Los saldos a favor los ven el dueño y el contador' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe211_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  return jsonb_build_object('rol', v_rol,
    'detectados', coalesce((select jsonb_agg(jsonb_build_object(
        'factura_id', d.factura_id, 'nota_id', d.nota_id, 'notas', to_jsonb(d.notas), 'location_id', d.location_id,
        'supplier_id', d.supplier_id, 'emisor_nombre', d.emisor_nombre, 'consecutivo', d.factura_consecutivo,
        'clave_fin', d.factura_clave_fin, 'nota_clave_fin', d.nota_clave_fin, 'moneda', d.moneda, 'monto', d.monto,
        'origen', d.origen, 'estado', d.estado, 'pago_en', d.pago_en, 'nota_recibido', d.nota_recibido)
        order by d.emisor_nombre, d.nota_recibido, d.nota_id)
      from public._fe_saldos_detectar(p_local) d), '[]'::jsonb),
    'en_caja', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'factura_id', s.fe_factura_id, 'nota_id', s.fe_nota_id, 'location_id', s.location_id,
        'supplier_id', s.supplier_id, 'proveedor', sp.name, 'origen', s.fe_origen, 'monto', s.amount_crc,
        'aplicado', coalesce(ap.aplicado, 0),
        'saldo', case when s.cerrado_en is null then s.amount_crc - coalesce(ap.aplicado, 0) else 0 end,
        'aplicaciones', coalesce(ap.n, 0), 'abierto_en', s.created_at, 'pago_en', s.fe_pago_en,
        'nota_clave_fin', right(n.clave, 10), 'factura_clave_fin', right(f.clave, 10), 'consecutivo', f.consecutivo,
        'cerrado_en', s.cerrado_en, 'cerrado_motivo', s.cerrado_motivo, 'cerrado_nota', s.cerrado_nota,
        'notas', to_jsonb(s.fe_notas), 'revisar_en', s.revisar_en, 'revisar_motivo', s.revisar_motivo)
        order by (s.cerrado_en is not null), sp.name, s.created_at, s.id)
      from public.supplier_credits s
      left join public.suppliers sp on sp.id = s.supplier_id
      left join public.fe_comprobantes n on n.id = s.fe_nota_id
      left join public.fe_comprobantes f on f.id = s.fe_factura_id
      left join lateral (select sum(a.amount_applied) as aplicado, count(*) as n from public.credit_applications a
                          where a.credit_id = s.id and not a.reversed) ap on true
     where s.fe_nota_id is not null and s.cerrado_motivo is distinct from 'revertir'
       and (p_local is null or s.location_id = p_local)
       and public._fe211_puede_local(s.location_id)), '[]'::jsonb));
end;
$function$;
revoke all on function public.fe_saldos_registro(text) from public, anon, authenticated;
grant execute on function public.fe_saldos_registro(text) to authenticated;

-- ── 7. Pasar a Caja (D-B2: lo confirma una persona) ─────────────────────────────────────────────────────────────────
-- Vuelve a calcular en la base (no confía en lo que mandó la pantalla). «dif_pago» pide por qué (3–500).
create function public.fe_saldo_abrir(p_nota uuid, p_factura uuid, p_texto text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_loc text;
  v_ya  uuid;
  v_notas uuid[];
  d     record;
  v_id  uuid;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Pasar un saldo a favor a Caja lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if v_txt is not null and (length(v_txt) < 3 or length(v_txt) > 500) then
    raise exception 'La nota tiene que tener de 3 a 500 caracteres' using errcode = '22023';
  end if;
  select coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) into v_loc
    from public.fe_comprobantes c left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
   where c.id = p_factura;
  if not found then
    raise exception 'Esa factura no existe' using errcode = '22023';
  end if;
  if v_loc is null or not public._fe211_puede_local(v_loc) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  -- candado por FACTURA (ronda 2): dos notas de la misma factura no se abren a la vez
  perform pg_advisory_xact_lock(hashtextextended('fe-saldo:' || p_factura::text, 225));
  -- ronda 4 (H2): ANTES de calcular, el candado de TODAS las notas unidas a la factura y de p_nota, en orden (el mismo
  -- de fe_nota_decidir y fe_nota_deshacer): nadie cambia una nota de la diferencia entre el cálculo y el alta
  v_notas := array(select distinct n.nota_id from public._fe_notas(null, null) n where n.factura_id = p_factura and n.nota_id is not null);
  perform pg_advisory_xact_lock(hashtextextended('fe-nota:' || x::text, 212))
     from (select distinct y as x from unnest(array_append(v_notas, p_nota)) y) z
    order by x;
  select s.id into v_ya from public.supplier_credits s
   where s.fe_nota_id = p_nota and s.fe_factura_id = p_factura and s.cerrado_motivo is distinct from 'revertir';
  if v_ya is not null then
    return jsonb_build_object('resultado', 'ya_estaba', 'id', v_ya);
  end if;
  if exists (select 1 from public.supplier_credits s
              where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir') then
    raise exception 'Esa nota ya tiene un saldo a favor en Caja (de otra factura): deshacelo primero' using errcode = '22023';
  end if;
  select * into d from public._fe_saldos_detectar(v_loc) x where x.nota_id = p_nota and x.factura_id = p_factura;
  if not found then
    raise exception 'Ese saldo ya no está para pasar a Caja (actualizá la lista)' using errcode = '22023';
  end if;
  if d.estado <> 'por_abrir' then
    raise exception '%', case d.estado
      when 'falta_decidir' then 'Primero decidí qué corrige la nota'
      when 'en_dolares' then 'Caja todavía no aplica saldos en dólares'
      when 'sin_proveedor' then 'El pago no tiene proveedor: vinculá el emisor con un proveedor de Caja'
      when 'otro_local' then 'El pago es de otro local que la factura: revisalo a mano'
      else 'El pago cubre varias facturas: la diferencia se revisa a mano' end using errcode = '22023';
  end if;
  if d.origen = 'dif_pago' and v_txt is null then
    raise exception 'Confirmá por qué (de 3 a 500 caracteres): ¿se pagó el total sin descontar la nota?' using errcode = '22023';
  end if;
  -- (si la diferencia trae una nota que no estaba en los candados, se unió recién: que se actualice la lista)
  if exists (select 1 from unnest(d.notas) x where x <> p_nota and not (x = any (v_notas))) then
    raise exception 'Las notas de esa factura cambiaron mientras se pasaba a Caja (actualizá la lista)' using errcode = '22023';
  end if;
  insert into public.supplier_credits (supplier_id, origin, amount_crc, amount_usd, currency, fecha_origen, motivo, referencia,
                                       created_by, location_id, fe_nota_id, fe_factura_id, fe_notas, fe_origen, fe_pago_movimiento_id,
                                       fe_pago_en, fe_rol)
  values (d.supplier_id, 'nota_credito', d.monto, 0, 'CRC', (d.nota_recibido at time zone 'America/Costa_Rica')::date,
          case d.origen when 'nc_posterior' then 'Nota de crédito electrónica llegada después del pago'
                        else 'Pago de la factura sin descontar la nota de crédito' end
            || ' · factura …' || right(coalesce(d.factura_clave_fin, ''), 4) || coalesce(' · ' || v_txt, ''),
          'NC …' || coalesce(d.nota_clave_fin, ''), v_uid, d.location_id, p_nota, p_factura,
          (select array_agg(distinct x order by x) from unnest(array_append(d.notas, p_nota)) x), d.origen, d.pago_movimiento,
          d.pago_en, v_rol)
  returning id into v_id;
  insert into public.fe_saldo_bitacora (credito_id, accion, motivo, monto, texto, por, rol)
  values (v_id, 'abrir', d.origen, d.monto, v_txt, v_uid, v_rol);
  return jsonb_build_object('resultado', 'abierto', 'id', v_id, 'monto', d.monto, 'origen', d.origen);
end;
$function$;
revoke all on function public.fe_saldo_abrir(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.fe_saldo_abrir(uuid, uuid, text) to authenticated;

-- ── 8. Cerrar (ya lo descontaron · devolvió la plata · deshacer) y reabrir ─────────────────────────────────────────
-- «revertir» solo sin nada aplicado (lo aplicado en Caja no se toca desde acá). Cerrar deja el saldo en 0: lo aplicado
-- antes queda como está.
create function public.fe_saldo_cerrar(p_credito uuid, p_motivo text, p_texto text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  s     record;
  v_ap  numeric;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Cerrar un saldo a favor lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if p_motivo is null or p_motivo not in ('descontado', 'devolvio', 'revertir') then
    raise exception 'Motivo inválido' using errcode = '22023';
  end if;
  if v_txt is null or length(v_txt) < 3 or length(v_txt) > 500 then
    raise exception 'Escribí por qué (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select c.id, c.location_id, c.fe_nota_id, c.cerrado_en, c.amount_crc into s
    from public.supplier_credits c where c.id = p_credito for update;
  if not found or s.fe_nota_id is null then
    raise exception 'Ese saldo no es de una nota de crédito electrónica' using errcode = '22023';
  end if;
  if not public._fe211_puede_local(s.location_id) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if s.cerrado_en is not null then
    return jsonb_build_object('resultado', 'ya_estaba');
  end if;
  select coalesce(sum(a.amount_applied), 0) into v_ap from public.credit_applications a where a.credit_id = p_credito and not a.reversed;
  if p_motivo = 'revertir' and v_ap > 0 then
    raise exception 'Ya se aplicó en Caja: no se puede deshacer. Si el proveedor ya lo descontó, usá «Ya lo descontaron»' using errcode = '22023';
  end if;
  update public.supplier_credits c set cerrado_en = now(), cerrado_por = v_uid, cerrado_motivo = p_motivo, cerrado_nota = v_txt
   where c.id = p_credito;
  insert into public.fe_saldo_bitacora (credito_id, accion, motivo, monto, texto, por, rol)
  values (p_credito, 'cerrar', p_motivo, s.amount_crc - v_ap, v_txt, v_uid, v_rol);
  return jsonb_build_object('resultado', 'cerrado', 'saldo_cerrado', s.amount_crc - v_ap);
end;
$function$;
revoke all on function public.fe_saldo_cerrar(uuid, text, text) from public, anon, authenticated;
grant execute on function public.fe_saldo_cerrar(uuid, text, text) to authenticated;

-- Reabrir: deshace «ya lo descontaron» o «devolvió la plata» (un «revertir» no se reabre: se vuelve a pasar a Caja)
create function public.fe_saldo_reabrir(p_credito uuid, p_texto text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  s     record;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Reabrir un saldo a favor lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if v_txt is null or length(v_txt) < 3 or length(v_txt) > 500 then
    raise exception 'Escribí por qué se reabre (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select c.id, c.location_id, c.fe_nota_id, c.cerrado_motivo into s from public.supplier_credits c where c.id = p_credito for update;
  if not found or s.fe_nota_id is null then
    raise exception 'Ese saldo no es de una nota de crédito electrónica' using errcode = '22023';
  end if;
  if not public._fe211_puede_local(s.location_id) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if s.cerrado_motivo is null then
    return jsonb_build_object('resultado', 'ya_estaba');
  end if;
  if s.cerrado_motivo = 'revertir' then
    raise exception 'Un saldo deshecho no se reabre: pasalo a Caja otra vez desde la lista' using errcode = '22023';
  end if;
  update public.supplier_credits c set cerrado_en = null, cerrado_por = null, cerrado_motivo = null, cerrado_nota = null
   where c.id = p_credito;
  insert into public.fe_saldo_bitacora (credito_id, accion, motivo, texto, por, rol)
  values (p_credito, 'reabrir', s.cerrado_motivo, v_txt, v_uid, v_rol);
  return jsonb_build_object('resultado', 'reabierto');
end;
$function$;
revoke all on function public.fe_saldo_reabrir(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_saldo_reabrir(uuid, text) to authenticated;

-- ── 9. fe_nota_decidir: cuerpo de la 212 + la guarda de emisor y local al unir a mano (hallazgo 276, I9) ─────────────
create or replace function public.fe_nota_decidir(p_nota uuid, p_decision text, p_factura uuid default null, p_efecto text default null,
                                       p_texto text default null, p_descontado boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid  uuid := auth.uid();
  v_rol  text := public._fe_rol_compras();
  v_txt  text := nullif(btrim(coalesce(p_texto, '')), '');
  v_n    record;
  v_f    record;
  v_prev public.fe_nota_decisiones%rowtype;
  v_fid  uuid;
  v_ef   text;
  v_id   uuid;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo decide el dueño o el contador' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('unir', 'sin_factura', 'efecto') then
    raise exception 'Decisión inválida' using errcode = '22023';
  end if;
  if v_txt is null or length(v_txt) < 3 or length(v_txt) > 500 then
    raise exception 'Escribí por qué (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  if p_efecto is not null and p_efecto not in ('anula', 'devolucion', 'ajuste_precio', 'sin_efecto') then
    raise exception 'Efecto inválido' using errcode = '22023';
  end if;
  select c.id, c.tipo, c.moneda, coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el,
         regexp_replace(coalesce(c.emisor_cedula, ''), '\D', '', 'g') as ced   -- 225 (276)
    into v_n
    from public.fe_comprobantes c left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
   where c.id = p_nota;
  if not found or v_n.tipo not in ('nota_credito', 'nota_debito') then
    raise exception 'Esa nota no existe' using errcode = '22023';
  end if;
  if v_n.el is not null and not public._fe211_puede_local(v_n.el) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-nota:' || p_nota::text, 212));
  -- 225 ronda 3 (hallazgo 344): con un saldo a favor vivo (abierto o cerrado sin deshacer) la nota no se cambia
  if exists (select 1 from public.supplier_credits s
              where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir') then
    raise exception '%', public._fe_nota_bloqueo_texto(p_nota) using errcode = '22023';
  end if;
  select * into v_prev from public.fe_nota_decisiones d where d.comprobante_id = p_nota and d.vigente;

  if p_decision = 'unir' then
    if p_factura is null then
      raise exception 'Elegí la factura' using errcode = '22023';
    end if;
    select c.id, c.tipo, c.moneda, regexp_replace(coalesce(c.emisor_cedula, ''), '\D', '', 'g') as ced,   -- 225 (276)
           coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el
      into v_f
      from public.fe_comprobantes c left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
     where c.id = p_factura;
    if not found or v_f.tipo not in ('factura', 'tiquete', 'factura_compra') then
      raise exception 'Esa factura no existe' using errcode = '22023';
    end if;
    if v_f.moneda <> v_n.moneda then
      raise exception 'La nota y la factura están en monedas distintas' using errcode = '22023';
    end if;
    -- 225 (hallazgo 276, invariante I9): unir a mano también exige el MISMO emisor y el MISMO local (efectivo)
    if v_f.ced is distinct from v_n.ced or v_n.ced = '' then
      raise exception 'La factura es de otro emisor: una nota solo corrige facturas de quien la emitió' using errcode = '22023';
    end if;
    if v_f.el is distinct from v_n.el then
      raise exception 'La factura es de otro local: una nota solo se une a facturas del mismo local' using errcode = '22023';
    end if;
    if p_descontado then
      raise exception '«Ya lo descontaron» va aparte, con la nota ya unida' using errcode = '22023';
    end if;
    v_fid := p_factura;
    v_ef := p_efecto;
  elsif p_decision = 'sin_factura' then
    if p_factura is not null or p_efecto is not null or p_descontado then
      raise exception '«No tenemos esa factura» no lleva factura ni efecto' using errcode = '22023';
    end if;
  else
    if p_efecto is null and not coalesce(p_descontado, false) then
      raise exception 'Elegí qué corrige la nota' using errcode = '22023';
    end if;
    if not exists (select 1 from public._fe_notas(null, null) x where x.nota_id = p_nota and x.vinculo in ('unida', 'historica')) then
      raise exception 'Primero uní la nota a su factura' using errcode = '22023';
    end if;
    -- conserva la factura elegida a mano y el efecto anterior si solo se marca «Ya lo descontaron»
    v_fid := case when v_prev.id is not null then v_prev.factura_id end;
    v_ef := coalesce(p_efecto, case when v_prev.id is not null then v_prev.efecto end);
  end if;

  if v_prev.id is not null then
    update public.fe_nota_decisiones d set vigente = false, reemplazada_por = v_uid, reemplazada_en = now()
     where d.id = v_prev.id;
  end if;
  insert into public.fe_nota_decisiones (comprobante_id, location_id, decision, factura_id, efecto, descontado, nota, por, rol)
  values (p_nota, v_n.el, p_decision, v_fid, v_ef, coalesce(p_descontado, false) and p_decision = 'efecto', v_txt, v_uid, v_rol)
  returning id into v_id;
  return jsonb_build_object('resultado', 'ok', 'id', v_id);
end;
$function$;
revoke all on function public.fe_nota_decidir(uuid, text, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.fe_nota_decidir(uuid, text, uuid, text, text, boolean) to authenticated;

-- ── 10. fe_nota_deshacer: cuerpo de la 212 + la misma guarda (hallazgo 344) ─────────────────────────────────────────
create or replace function public.fe_nota_deshacer(p_nota uuid, p_texto text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  v_loc text;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Lo deshace el dueño o el contador' using errcode = '42501';
  end if;
  if v_txt is null or length(v_txt) < 3 or length(v_txt) > 500 then
    raise exception 'Escribí por qué se deshace (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select d.location_id into v_loc from public.fe_nota_decisiones d where d.comprobante_id = p_nota and d.vigente;
  if not found then
    return jsonb_build_object('resultado', 'ya_estaba');
  end if;
  if v_loc is not null and not public._fe211_puede_local(v_loc) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-nota:' || p_nota::text, 212));
  -- 225 ronda 3 (hallazgo 344)
  if exists (select 1 from public.supplier_credits s
              where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir') then
    raise exception '%', public._fe_nota_bloqueo_texto(p_nota) using errcode = '22023';
  end if;
  update public.fe_nota_decisiones d set vigente = false, reemplazada_por = v_uid, reemplazada_en = now(), nota_baja = v_txt
   where d.comprobante_id = p_nota and d.vigente;
  return jsonb_build_object('resultado', 'deshecho');
end;
$function$;
revoke all on function public.fe_nota_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_nota_deshacer(uuid, text) to authenticated;

-- ── 11. Confirmar un saldo «a revisar» (hallazgo 345; owner y contador) ─────────────────────────────────────────────
-- El pago de la factura se borró o cambió: una persona mira y confirma que el saldo sigue valiendo (si no, «Deshacer»).
create function public.fe_saldo_confirmar(p_credito uuid, p_texto text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid uuid := auth.uid();
  v_rol text := public._fe_rol_compras();
  v_txt text := nullif(btrim(coalesce(p_texto, '')), '');
  s     record;
  v_vig text;
begin
  if v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Confirmar un saldo a favor lo hace el dueño o el contador' using errcode = '42501';
  end if;
  if v_txt is null or length(v_txt) < 3 or length(v_txt) > 500 then
    raise exception 'Escribí por qué sigue valiendo (de 3 a 500 caracteres)' using errcode = '22023';
  end if;
  select c.id, c.location_id, c.fe_nota_id, c.revisar_en, c.revisar_motivo into s
    from public.supplier_credits c where c.id = p_credito for update;
  if not found or s.fe_nota_id is null then
    raise exception 'Ese saldo no es de una nota de crédito electrónica' using errcode = '22023';
  end if;
  if not public._fe211_puede_local(s.location_id) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  if s.revisar_en is null then
    return jsonb_build_object('resultado', 'ya_estaba');
  end if;
  -- ronda 4 (H1): solo se confirma si el saldo se sigue armando igual en el cruce
  v_vig := public._fe_saldo_vigente(p_credito);
  if v_vig is not null then
    raise exception 'No se puede confirmar: %. Si no correspondía, «Deshacer»; si ya se usó, hablalo con el contador', v_vig using errcode = '22023';
  end if;
  update public.supplier_credits c set revisar_en = null, revisar_motivo = null where c.id = p_credito;
  insert into public.fe_saldo_bitacora (credito_id, accion, motivo, texto, por, rol)
  values (p_credito, 'confirmar', s.revisar_motivo, v_txt, v_uid, v_rol);
  return jsonb_build_object('resultado', 'confirmado');
end;
$function$;
revoke all on function public.fe_saldo_confirmar(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_saldo_confirmar(uuid, text) to authenticated;

-- ── 12. Texto del freno de una nota con saldo (ronda 4, H4) ─────────────────────────────────────────────────────────
-- Dice qué hacer de verdad: con algo ya aplicado en Caja no hay reabrir ni deshacer que valga.
create function public._fe_nota_bloqueo_texto(p_nota uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select case
    when exists (select 1 from public.supplier_credits s
                  where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_motivo is distinct from 'revertir'
                    and exists (select 1 from public.credit_applications a where a.credit_id = s.id and not a.reversed))
      then 'Esta nota tiene un saldo a favor que ya se usó en Caja: no se puede cambiar. Hablalo con el contador'
    when exists (select 1 from public.supplier_credits s
                  where s.fe_nota_id is not null and p_nota = any (s.fe_notas) and s.cerrado_en is not null
                    and s.cerrado_motivo is distinct from 'revertir')
      then 'Esta nota tiene un saldo a favor cerrado en Caja: para cambiarla, reabrilo y deshacelo en «Saldos a favor»'
    else 'Esta nota tiene un saldo a favor en Caja: primero deshacelo en «Saldos a favor»'
  end;
$function$;
revoke all on function public._fe_nota_bloqueo_texto(uuid) from public, anon, authenticated;
