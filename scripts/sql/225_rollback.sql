-- 225_rollback · vuelta atrás de la mig 225 (registro de saldos a favor de NC electrónicas). UNA transacción.
-- Devuelve fe_nota_decidir y fe_nota_deshacer (ronda 3) al cuerpo de la 212. Saca las funciones, los triggers, la bitácora y las columnas nuevas de
-- supplier_credits. Lo que se pierde es el vínculo con la nota, el local y el cierre: por eso,
-- si hay datos, primero se exportan (fuera del repo) y se marca `set satori.rollback_225_exportado = 'si'`:
--   begin read only;
--   select jsonb_build_object('creditos', (select coalesce(jsonb_agg(s order by s.created_at), '[]') from public.supplier_credits s where s.fe_nota_id is not null),
--                             'bitacora', (select coalesce(jsonb_agg(b order by b.en), '[]') from public.fe_saldo_bitacora b))::text;
--   rollback;
-- Sin el local, un crédito de NC se aplicaría en cualquier local (D-B4), y uno cerrado volvería a valer: antes de sacar
-- las columnas, TODOS los créditos de NC electrónica quedan con saldo 0 (monto = lo ya aplicado; lo aplicado no cambia).
-- Lo que quedaba abierto está en la exportación: si hace falta, owner o manager lo cargan a mano en Caja.
-- El .sql de la 225 no se borra del repo si ya está en el ledger (regla 10).
begin;
do $rb225$
begin
  if to_regclass('public.fe_saldo_bitacora') is null then
    raise exception '225 rollback: la 225 no está aplicada: no hay nada que deshacer';
  end if;
  if (exists (select 1 from public.fe_saldo_bitacora) or exists (select 1 from public.supplier_credits where fe_nota_id is not null))
     and coalesce(current_setting('satori.rollback_225_exportado', true), '') <> 'si' then
    raise exception '225 rollback: hay saldos o bitácora: exportalos primero (ver el encabezado) y marcá satori.rollback_225_exportado';
  end if;
end
$rb225$;
-- fe_nota_decidir vuelve al cuerpo de la 212 (sin la guarda de emisor y local del hallazgo 276)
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
  select c.id, c.tipo, c.moneda, coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) as el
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
  select * into v_prev from public.fe_nota_decisiones d where d.comprobante_id = p_nota and d.vigente;

  if p_decision = 'unir' then
    if p_factura is null then
      raise exception 'Elegí la factura' using errcode = '22023';
    end if;
    select c.id, c.tipo, c.moneda into v_f from public.fe_comprobantes c where c.id = p_factura;
    if not found or v_f.tipo not in ('factura', 'tiquete', 'factura_compra') then
      raise exception 'Esa factura no existe' using errcode = '22023';
    end if;
    if v_f.moneda <> v_n.moneda then
      raise exception 'La nota y la factura están en monedas distintas' using errcode = '22023';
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

-- ronda 3 (344): fe_nota_deshacer vuelve al cuerpo de la 212 (sin la guarda del saldo vivo)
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
  update public.fe_nota_decisiones d set vigente = false, reemplazada_por = v_uid, reemplazada_en = now(), nota_baja = v_txt
   where d.comprobante_id = p_nota and d.vigente;
  return jsonb_build_object('resultado', 'deshecho');
end;
$function$;
revoke all on function public.fe_nota_deshacer(uuid, text) from public, anon, authenticated;
grant execute on function public.fe_nota_deshacer(uuid, text) to authenticated;

drop function public.fe_saldo_confirmar(uuid, text);
-- ronda 4 (H1/H4)
drop trigger trg_fe_saldo_vinculo_clasif on public.fe_clasificaciones;
drop trigger trg_fe_saldo_vinculo_cruce on public.fe_cruces;
drop trigger trg_fe_saldo_vinculo_grupo on public.fe_pago_grupos;
drop trigger trg_fe_saldo_vinculo_foto on public.documents;
drop trigger trg_fe_saldo_vinculo_ref on public.fe_referencias;   -- ronda 5
drop trigger trg_fe_saldo_vinculo_dec on public.fe_nota_decisiones;   -- ronda 5
drop trigger trg_fe_saldo_vinculo_foto_upd on public.documents;
drop function public._fe_saldo_vinculo_cambio();
drop function public._fe_saldo_marcar(uuid[], uuid[], uuid[], text[]);
drop function public._fe_nota_bloqueo_texto(uuid);
drop trigger trg_caja_pago_fe_revisar on public.cash_movements;
drop function public._caja_pago_fe_revisar();
drop trigger trg_credito_fe_una_por_nota on public.supplier_credits;
drop function public._credito_fe_una_por_nota();
drop function public.fe_saldo_reabrir(uuid, text);
drop function public.fe_saldo_cerrar(uuid, text, text);
drop function public.fe_saldo_abrir(uuid, uuid, text);
drop function public.fe_saldos_registro(text);
drop function public._fe_saldo_vigente(uuid);
drop function public._fe_saldos_detectar(text, boolean);
drop function public._caja_fecha_pago(uuid);
drop trigger trg_credito_fe_no_borrar on public.supplier_credits;
drop function public._credito_fe_no_borrar();
drop trigger trg_credito_aplicar_guarda on public.credit_applications;
drop function public._credito_aplicar_guarda();
drop table public.fe_saldo_bitacora;
drop function public._fe_saldo_bitacora_inmutable();
drop index public.supplier_credits_location_idx;
drop index public.supplier_credits_fe_nota_un;
drop index public.supplier_credits_fe_dif_un;
drop index public.supplier_credits_fe_pago_idx;
alter table public.supplier_credits
  drop constraint supplier_credits_revisar_chk,
  drop constraint supplier_credits_cerrado_chk,
  drop constraint supplier_credits_fe_chk,
  drop constraint supplier_credits_fe_origen_chk;
-- ronda 2 (verificador): sin las columnas, un crédito de NC quedaría SIN local y se aplicaría en cualquier local (D-B4).
-- Por eso TODOS los créditos de NC electrónica quedan con saldo 0 (monto = lo aplicado): lo aplicado sigue igual y no se
-- puede aplicar nada más. Lo que quedaba abierto está en la exportación; si hace falta, se carga a mano en Caja.
update public.supplier_credits s
   set amount_crc = coalesce((select sum(a.amount_applied) from public.credit_applications a where a.credit_id = s.id and not a.reversed), 0),
       motivo = left(coalesce(s.motivo, '') || ' · (vuelta atrás de la 225: saldo cerrado)', 500)
 where s.fe_nota_id is not null;
alter table public.supplier_credits
  drop column revisar_motivo,
  drop column revisar_en,
  drop column cerrado_nota,
  drop column cerrado_motivo,
  drop column cerrado_por,
  drop column cerrado_en,
  drop column fe_rol,
  drop column fe_pago_en,
  drop column fe_pago_movimiento_id,
  drop column fe_origen,
  drop column fe_notas,
  drop column fe_factura_id,
  drop column fe_nota_id,
  drop column location_id;
commit;
