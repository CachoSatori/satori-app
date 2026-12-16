-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 275 · Proveedor con varias «cuentas» de receptor: cada cuenta decide si la factura   ║
-- ║       genera su pendiente (272), es de otra empresa (207) o sigue normal              ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Pedido del dueño (handoff 16-dic): un proveedor factura a la MISMA cédula del receptor pero a distintas «cuentas» que
-- solo se distinguen por el nombre del receptor en el XML (Receptor/Nombre = «SOCIEDAD ( CUENTA A )»). Solo una cuenta
-- es del restaurante y tiene que generar su pendiente (mecanismo de la 272); las otras son de otra empresa y salen del
-- P&L (clase «otra_empresa» de la 207). Configurable POR PROVEEDOR: nada de este proveedor está escrito acá.
-- Diagnóstico (prod, solo lectura, 16-dic): el XML trae la cuenta solo dentro de los paréntesis de Receptor/Nombre (y de
-- NombreComercial); el código de cliente del proveedor sale solo en el PDF, NO en el XML. Por eso la regla es por el
-- texto de la cuenta, no por un número.
--
-- QUÉ HACE
--   1. fe_comprobantes.receptor_nombre (nullable, ≤ 200): lo manda la Edge fe-ingesta nueva (parseFe). fe_ingestar se
--      reemplaza (guarda md5 = cuerpo de la 212, el de prod y staging el 16-dic) con UN cambio: guarda ese campo.
--      Una Edge anterior no lo manda: queda null (sin cuenta, ninguna regla aplica).
--   2. _fe_receptor_cuenta(nombre): la cuenta = el texto de los ÚLTIMOS paréntesis del nombre, en mayúsculas y con los
--      espacios juntados («SOCIEDAD ( Cuenta  a )» → «CUENTA A»). Sin paréntesis: null.
--   3. proveedor_fe_cuenta_regla: bitácora de reglas (una fila por cambio; la vigente manda) proveedor + cuenta →
--      destino «pendiente» | «otra_empresa» | «normal» (activo false = regla quitada). desde = cuándo se puso: solo las
--      FE emitidas desde ahí (y desde el corte FE) se tocan. Leen owner y contador; nadie escribe directo.
--   4. proveedor_fe_cuenta_regla_guardar(proveedor, cuenta, destino, nota): SOLO owner (toca plata: decide qué genera un
--      pendiente). destino null = quitar. Línea en suppliers_bitacora (columna fe_cuenta_receptor).
--      proveedor_fe_cuentas(proveedor): owner y contador; las reglas vigentes y las cuentas vistas en sus FE desde el
--      corte (cuántas, la última), para la ficha del proveedor. Sin montos.
--   5. _fe_cuenta_destino(comprobante): si el proveedor del emisor (fe_emisor_proveedor) NO tiene reglas vigentes → null
--      (todo sigue como antes: la 272 decide sola). Si tiene: el destino de la regla de su cuenta, o 'sin_regla'
--      (cuenta sin regla o sin nombre del receptor), o 'antes_de_la_regla' (emitida antes de la regla o del corte).
--   6. La generación de la 272 (trigger _fe_comprobante_genera_pendiente, reemplazado con guarda md5) se FRENA para una
--      factura o tiquete cuyo destino no es null ni 'pendiente': con reglas, solo la cuenta «pendiente» genera. NO cambia
--      _fe_pendiente_generar (la única vía que escribe cash_movements sigue siendo la firmada de la 272; I5) y sigue
--      exigiendo la marca de la 272 en el proveedor. Las NC no se frenan (pasan a «revisar» el pendiente de su factura).
--   7. Trigger nuevo AFTER INSERT OR UPDATE OF receptor_nombre, fecha_emision, estado_parseo, tipo en fe_comprobantes
--      (_fe_comprobante_cuenta_receptor; corre ANTES del de la 272 por nombre):
--      · «otra_empresa»: si la FE no tiene clasificación vigente, inserta la de la 207 (clase otra_empresa, rol
--        'regla_275', por = el owner que puso la regla, nota con la cuenta). Una clasificación hecha por una persona
--        nunca se pisa. Sale del P&L (fe_comprobantes_pl) y del cruce como cualquier «otra empresa».
--      · «pendiente»: cuando el nombre del receptor llega DESPUÉS (reparseo o relectura), llama a _fe_pendiente_generar
--        (idempotente por clave) para que la factura no quede sin su pendiente. En el insert lo hace el trigger de la 272.
--      · Anota lo aplicado en fe_cuenta_aplicada (una fila por FE). Un error NUNCA frena la ingesta (warning).
--   8. fe_receptor_completar(clave, sha, nombre): SOLO service_role, para el script de reparseo
--      (scripts/fe/275-reparseo-receptor.mjs, se corre en prod con firma): llena receptor_nombre solo si está vacío y
--      solo con el XML de ese sha. No pisa nada.
-- NO toca: _fe_pendiente_generar ni ninguna escritura a cash_movements (I5), fe_conciliacion, fe_reclasificar, la vista
-- fe_comprobantes_pl, sagrados, cierres. Sin pg_net. Las FE viejas no generan nada (desde = la regla).
-- Guarda (R13): ledger 273 sí, 275 no; md5 de fe_ingestar (212) y del trigger de la 272; nada de la 275 existe.
-- Vuelta atrás: scripts/sql/275_rollback.sql. Pruebas: scripts/sql/275_pruebas.py. PASE: docs/pases/PASE-275-fe-cuenta-receptor.md.

begin;

-- ── 0. Guarda ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda275$
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '275') then
    raise exception '275: la 275 ya está en el ledger: se para sin tocar nada';
  end if;
  if not exists (select 1 from supabase_migrations.schema_migrations where version = '273') then
    raise exception '275: falta la 273 en el ledger: se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.fe_ingestar(jsonb)'))
     is distinct from 'eba0017160e7dde30500bac88a776a6b' then
    raise exception '275: fe_ingestar no es el de la 212 (md5): se para sin tocar nada';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public._fe_comprobante_genera_pendiente()'))
     is distinct from 'b91dcefb996c020d58d5f50f10985deb' then
    raise exception '275: _fe_comprobante_genera_pendiente no es el de la 272 (md5): se para sin tocar nada';
  end if;
  if to_regprocedure('public._fe_pendiente_generar(uuid)') is null or to_regclass('public.fe_clasificaciones') is null
     or to_regclass('public.fe_emisor_proveedor') is null or to_regprocedure('public.fe_corte_historico()') is null
     or to_regclass('public.suppliers_bitacora') is null then
    raise exception '275: falta algo de la 207/209/231/272: se para sin tocar nada';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fe_comprobantes'
              and column_name = 'receptor_nombre')
     or to_regclass('public.proveedor_fe_cuenta_regla') is not null or to_regclass('public.fe_cuenta_aplicada') is not null
     or to_regprocedure('public._fe_cuenta_destino(uuid)') is not null then
    raise exception '275: ya existe algo de la 275: se para sin tocar nada';
  end if;
end
$guarda275$;

-- ── 1. Nombre del receptor ────────────────────────────────────────────────────────────────────────────────────────
alter table public.fe_comprobantes add column receptor_nombre text
  constraint fe_comprobantes_receptor_nombre_chk check (receptor_nombre is null or length(receptor_nombre) <= 200);
comment on column public.fe_comprobantes.receptor_nombre is
  'Mig 275. Receptor/Nombre del XML (espacios juntados, ≤ 200). La cuenta del receptor = el texto de sus últimos paréntesis (_fe_receptor_cuenta). Null en FE de una Edge anterior a la 275 o sin receptor (tiquete).';

-- ── 2. La cuenta (pura) ───────────────────────────────────────────────────────────────────────────────────────────
create function public._fe_receptor_cuenta(p_nombre text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $function$
  select nullif(upper(btrim(regexp_replace(substring(coalesce(p_nombre, '') from '.*\(([^()]*)\)'), '\s+', ' ', 'g'))), '');
$function$;
revoke all on function public._fe_receptor_cuenta(text) from public, anon, authenticated;

-- ── 3. Reglas por proveedor (bitácora: una fila por cambio) ───────────────────────────────────────────────────────
create table public.proveedor_fe_cuenta_regla (
  id             bigint generated always as identity primary key,
  supplier_id    uuid not null references public.suppliers (id) on delete cascade,
  cuenta         text not null check (cuenta ~ '^[A-Z0-9ÁÉÍÓÚÑÜ][A-Z0-9ÁÉÍÓÚÑÜ ._&/-]{0,39}$'),
  destino        text not null check (destino in ('pendiente', 'otra_empresa', 'normal')),
  activo         boolean not null,
  desde          timestamptz not null default now(),
  por            uuid not null references public.profiles (id),
  rol            text not null,
  nota           text check (nota is null or length(nota) <= 500),
  vigente        boolean not null default true,
  reemplazada_en timestamptz,
  constraint proveedor_fe_cuenta_regla_vigente_chk check (vigente = (reemplazada_en is null))
);
create unique index proveedor_fe_cuenta_regla_vigente_uq on public.proveedor_fe_cuenta_regla (supplier_id, cuenta) where vigente;
alter table public.proveedor_fe_cuenta_regla enable row level security;
revoke all on public.proveedor_fe_cuenta_regla from public, anon, authenticated;
grant select on public.proveedor_fe_cuenta_regla to authenticated;
create policy proveedor_fe_cuenta_regla_leer on public.proveedor_fe_cuenta_regla for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador'));
comment on table public.proveedor_fe_cuenta_regla is
  'Mig 275. Regla por proveedor y cuenta del receptor (texto de los paréntesis de Receptor/Nombre) → pendiente (la 272 genera su pendiente) · otra_empresa (clasificación 207) · normal (nada automático). Una fila por cambio; la vigente manda; activo false = quitada. Solo la escribe proveedor_fe_cuenta_regla_guardar (owner). desde = desde cuándo aplica.';

-- Lo aplicado (una fila por FE): para auditar y para la ficha
create table public.fe_cuenta_aplicada (
  comprobante_id uuid primary key references public.fe_comprobantes (id),
  regla_id       bigint references public.proveedor_fe_cuenta_regla (id),
  supplier_id    uuid references public.suppliers (id) on delete set null,
  cuenta         text,
  destino        text not null,
  resultado      text not null check (resultado in ('clasificada_otra_empresa', 'ya_clasificada', 'pendiente', 'normal',
                                                    'sin_regla', 'antes_de_la_regla', 'error')),
  motivo         text,
  en             timestamptz not null default now()
);
alter table public.fe_cuenta_aplicada enable row level security;
revoke all on public.fe_cuenta_aplicada from public, anon, authenticated;
grant select on public.fe_cuenta_aplicada to authenticated;
create policy fe_cuenta_aplicada_leer on public.fe_cuenta_aplicada for select to authenticated
  using ((select public.get_my_role())::text in ('owner', 'contador'));
comment on table public.fe_cuenta_aplicada is
  'Mig 275. Qué hizo la regla de cuenta del receptor con cada FE de un proveedor con reglas (la última vez que se evaluó). La escribe solo _fe_comprobante_cuenta_receptor.';

-- ── 4. Guardar / quitar una regla (solo owner) ────────────────────────────────────────────────────────────────────
create function public.proveedor_fe_cuenta_regla_guardar(p_supplier uuid, p_cuenta text, p_destino text default null,
                                                         p_nota text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_uid    uuid := auth.uid();
  v_rol    text := (select public.get_my_role())::text;
  v_s      public.suppliers%rowtype;
  v_cuenta text := upper(btrim(regexp_replace(coalesce(p_cuenta, ''), '\s+', ' ', 'g')));
  v_ant    public.proveedor_fe_cuenta_regla%rowtype;
  v_id     bigint;
  v_desde  timestamptz;
  v_activo boolean := p_destino is not null;
begin
  if v_uid is null or v_rol is distinct from 'owner' then
    raise exception 'SOLO_DUENO: las reglas por cuenta del receptor las pone o las saca el dueño' using errcode = '42501';
  end if;
  if p_supplier is null or v_cuenta = '' then
    raise exception 'proveedor_fe_cuenta_regla_guardar: faltan datos' using errcode = '22023';
  end if;
  if v_cuenta !~ '^[A-Z0-9ÁÉÍÓÚÑÜ][A-Z0-9ÁÉÍÓÚÑÜ ._&/-]{0,39}$' then
    raise exception 'CUENTA_INVALIDA: la cuenta es el texto entre paréntesis del receptor (letras, números, hasta 40)' using errcode = '22023';
  end if;
  if p_destino is not null and p_destino not in ('pendiente', 'otra_empresa', 'normal') then
    raise exception 'DESTINO_INVALIDO: pendiente, otra_empresa o normal' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fe-cuenta:' || p_supplier::text, 275));
  select * into v_s from public.suppliers s where s.id = p_supplier;
  if not found then
    raise exception 'No existe ese proveedor' using errcode = '22023';
  end if;
  if v_activo and (not v_s.is_active or v_s.fusionado_en is not null) then
    raise exception 'PROVEEDOR_INACTIVO: ese proveedor está dado de baja o unido a otro' using errcode = '22023';
  end if;
  select * into v_ant from public.proveedor_fe_cuenta_regla r where r.supplier_id = p_supplier and r.cuenta = v_cuenta and r.vigente;
  if (found and v_ant.activo = v_activo and (not v_activo or v_ant.destino = p_destino)) or (not found and not v_activo) then
    return jsonb_build_object('resultado', 'sin_cambio', 'cuenta', v_cuenta, 'destino', case when v_ant.activo then v_ant.destino end,
                              'desde', v_ant.desde);
  end if;
  update public.proveedor_fe_cuenta_regla r set vigente = false, reemplazada_en = now()
   where r.supplier_id = p_supplier and r.cuenta = v_cuenta and r.vigente;
  insert into public.proveedor_fe_cuenta_regla (supplier_id, cuenta, destino, activo, por, rol, nota)
  values (p_supplier, v_cuenta, coalesce(p_destino, v_ant.destino, 'normal'), v_activo, v_uid, v_rol, nullif(btrim(left(p_nota, 500)), ''))
  returning id, desde into v_id, v_desde;
  insert into public.suppliers_bitacora (supplier_id, proveedor, accion, columna, antes, despues, por, rol)
  values (p_supplier, v_s.name, 'cambio', 'fe_cuenta_receptor',
          v_cuenta || ' → ' || case when v_ant.id is not null and v_ant.activo then v_ant.destino else 'sin regla' end,
          v_cuenta || ' → ' || coalesce(p_destino, 'sin regla'), v_uid, v_rol);
  return jsonb_build_object('resultado', case when v_activo then 'guardada' else 'quitada' end, 'id', v_id, 'cuenta', v_cuenta,
                            'destino', p_destino, 'desde', v_desde);
end;
$function$;
revoke all on function public.proveedor_fe_cuenta_regla_guardar(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.proveedor_fe_cuenta_regla_guardar(uuid, text, text, text) to authenticated;
comment on function public.proveedor_fe_cuenta_regla_guardar(uuid, text, text, text) is
  'Mig 275. Pone (destino pendiente/otra_empresa/normal) o quita (destino null) la regla de una cuenta del receptor de un proveedor. Solo owner. Bitácora en la tabla y en suppliers_bitacora (fe_cuenta_receptor). Aplica a las FE emitidas desde ahora.';

-- Reglas vigentes y cuentas vistas en las FE del proveedor desde el corte (owner y contador; sin montos)
create function public.proveedor_fe_cuentas(p_supplier uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol text := (select public.get_my_role())::text;
begin
  if auth.uid() is null or v_rol is null or v_rol not in ('owner', 'contador') then
    raise exception 'Solo el dueño y el contador ven las cuentas del receptor' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'reglas', coalesce((select jsonb_agg(jsonb_build_object('cuenta', r.cuenta, 'destino', r.destino, 'desde', r.desde) order by r.cuenta)
                          from public.proveedor_fe_cuenta_regla r where r.supplier_id = p_supplier and r.vigente and r.activo), '[]'::jsonb),
    'vistas', coalesce((select jsonb_agg(jsonb_build_object('cuenta', x.cuenta, 'n', x.n, 'ultima', x.ultima) order by x.cuenta collate "C")
                          from (select coalesce(public._fe_receptor_cuenta(c.receptor_nombre), '') as cuenta, count(*)::integer as n,
                                       max(c.fecha_emision) as ultima
                                  from public.fe_comprobantes c
                                  join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo
                                 where ep.supplier_id = p_supplier and c.fecha_emision >= public.fe_corte_historico()
                                 group by 1) x), '[]'::jsonb));
end;
$function$;
revoke all on function public.proveedor_fe_cuentas(uuid) from public, anon, authenticated;
grant execute on function public.proveedor_fe_cuentas(uuid) to authenticated;
comment on function public.proveedor_fe_cuentas(uuid) is
  'Mig 275. Para la ficha del proveedor: reglas vigentes por cuenta del receptor y cuentas vistas en sus FE desde el corte (cuenta "" = sin nombre o sin paréntesis). Owner y contador.';

-- ── 5. Destino de una FE (interna) ─────────────────────────────────────────────────────────────────────────────────
create function public._fe_cuenta_destino(p_comprobante uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  c       public.fe_comprobantes%rowtype;
  v_sup   uuid;
  v_cta   text;
  v_r     public.proveedor_fe_cuenta_regla%rowtype;
begin
  select * into c from public.fe_comprobantes k where k.id = p_comprobante;
  if not found then
    return null;
  end if;
  select ep.supplier_id into v_sup from public.fe_emisor_proveedor ep where ep.cedula = c.emisor_cedula and ep.activo;
  if v_sup is null or not exists (select 1 from public.proveedor_fe_cuenta_regla r where r.supplier_id = v_sup and r.vigente and r.activo) then
    return null;   -- proveedor sin reglas: todo sigue como antes de la 275
  end if;
  v_cta := public._fe_receptor_cuenta(c.receptor_nombre);
  select * into v_r from public.proveedor_fe_cuenta_regla r
   where r.supplier_id = v_sup and r.vigente and r.activo and r.cuenta = v_cta;
  if not found then
    return jsonb_build_object('destino', 'sin_regla', 'supplier_id', v_sup, 'cuenta', v_cta);
  end if;
  if c.fecha_emision is null or c.fecha_emision < v_r.desde or c.fecha_emision < public.fe_corte_historico() then
    return jsonb_build_object('destino', 'antes_de_la_regla', 'supplier_id', v_sup, 'cuenta', v_cta, 'regla_id', v_r.id);
  end if;
  return jsonb_build_object('destino', v_r.destino, 'supplier_id', v_sup, 'cuenta', v_cta, 'regla_id', v_r.id, 'por', v_r.por);
end;
$function$;
revoke all on function public._fe_cuenta_destino(uuid) from public, anon, authenticated;

-- ── 6. La generación de la 272, frenada por la regla (mismo cuerpo + el freno) ─────────────────────────────────────
create or replace function public._fe_comprobante_genera_pendiente()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  begin
    -- 275: proveedor con reglas por cuenta del receptor: solo la cuenta «pendiente» genera (las NC siguen: avisan)
    if new.tipo in ('factura', 'tiquete')
       and coalesce(public._fe_cuenta_destino(new.id) ->> 'destino', 'pendiente') <> 'pendiente' then
      return null;
    end if;
    perform public._fe_pendiente_generar(new.id);
  exception when others then
    raise warning '272: la FE % no generó su pendiente (%: %): queda «error» y se reintenta al releerla', new.id, sqlstate, sqlerrm;
    begin
      insert into public.caja_pendiente_fe as p (comprobante_id, clave, estado, motivo)
      values (new.id, new.clave, 'error', left(sqlstate || ': ' || sqlerrm, 500))
      on conflict (clave) do update set estado = 'error', motivo = excluded.motivo, actualizado_en = now()
        where p.estado = 'error';
    exception when others then
      raise warning '272: tampoco se pudo anotar el error de la FE %', new.id;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_comprobante_genera_pendiente() from public, anon, authenticated;

-- ── 7. Aplicar la regla (trigger; corre antes del de la 272 por nombre) ───────────────────────────────────────────
create function public._fe_comprobante_cuenta_receptor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_d   jsonb;
  v_des text;
  v_res text;
begin
  begin
    v_d := public._fe_cuenta_destino(new.id);
    if v_d is null then
      return null;
    end if;
    v_des := v_d ->> 'destino';
    v_res := case v_des when 'otra_empresa' then 'clasificada_otra_empresa' else v_des end;
    if v_des = 'otra_empresa' then
      if exists (select 1 from public.fe_clasificaciones k where k.comprobante_id = new.id and k.vigente) then
        v_res := 'ya_clasificada';   -- una persona ya la clasificó (o ya lo hizo la regla): no se pisa
      else
        insert into public.fe_clasificaciones (comprobante_id, clase, location_origen, location_destino, nota, por, rol)
        values (new.id, 'otra_empresa', new.location_id, null,
                left('Regla del proveedor: la cuenta «' || coalesce(v_d ->> 'cuenta', '') || '» es de otra empresa (mig 275)', 500),
                (v_d ->> 'por')::uuid, 'regla_275');
      end if;
    elsif v_des = 'pendiente' and tg_op = 'UPDATE' and new.tipo in ('factura', 'tiquete')
          and old.receptor_nombre is distinct from new.receptor_nombre then
      -- el nombre llegó después (reparseo): la 272 no lo vio al insertar; su generador es idempotente por clave
      perform public._fe_pendiente_generar(new.id);
    end if;
    insert into public.fe_cuenta_aplicada as a (comprobante_id, regla_id, supplier_id, cuenta, destino, resultado)
    values (new.id, (v_d ->> 'regla_id')::bigint, (v_d ->> 'supplier_id')::uuid, v_d ->> 'cuenta', v_des, v_res)
    on conflict (comprobante_id) do update set regla_id = excluded.regla_id, supplier_id = excluded.supplier_id,
         cuenta = excluded.cuenta, destino = excluded.destino, resultado = excluded.resultado, motivo = null, en = now();
  exception when others then
    raise warning '275: la regla de cuenta no se aplicó a la FE % (%: %)', new.id, sqlstate, sqlerrm;
    begin
      insert into public.fe_cuenta_aplicada as a (comprobante_id, destino, resultado, motivo)
      values (new.id, coalesce(v_des, '?'), 'error', left(sqlstate || ': ' || sqlerrm, 500))
      on conflict (comprobante_id) do update set resultado = 'error', motivo = excluded.motivo, en = now();
    exception when others then
      raise warning '275: tampoco se pudo anotar el error de la FE %', new.id;
    end;
  end;
  return null;
end;
$function$;
revoke all on function public._fe_comprobante_cuenta_receptor() from public, anon, authenticated;
create trigger trg_fe_comprobante_cuenta_receptor
  after insert or update of receptor_nombre, fecha_emision, estado_parseo, tipo
  on public.fe_comprobantes
  for each row execute function public._fe_comprobante_cuenta_receptor();

-- ── 8. Completar el nombre de FE ya guardadas (solo service_role; script de reparseo con firma) ───────────────────
create function public.fe_receptor_completar(p_clave text, p_sha text, p_nombre text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  v_n integer;
begin
  if nullif(btrim(coalesce(p_nombre, '')), '') is null then
    return 'sin_nombre';
  end if;
  update public.fe_comprobantes c set receptor_nombre = left(regexp_replace(btrim(p_nombre), '\s+', ' ', 'g'), 200)
   where c.clave = p_clave and c.xml_sha256 = p_sha and c.receptor_nombre is null;
  get diagnostics v_n = row_count;
  return case when v_n = 1 then 'completado' else 'sin_cambio' end;
end;
$function$;
revoke all on function public.fe_receptor_completar(text, text, text) from public, anon, authenticated;
grant execute on function public.fe_receptor_completar(text, text, text) to service_role;
comment on function public.fe_receptor_completar(text, text, text) is
  'Mig 275. Solo service_role (script de reparseo). Llena receptor_nombre de una FE ya guardada SOLO si está vacío y SOLO con el XML de ese sha. Nunca pisa.';

-- ── 9. fe_ingestar: cuerpo de la 212 + receptor_nombre ────────────────────────────────────────────────────────────
create or replace function public.fe_ingestar(p jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $function$
declare
  c         jsonb := p -> 'comprobante';
  v_fuente  text  := p ->> 'fuente';
  v_clave   text  := c ->> 'clave';
  v_sha     text  := p ->> 'xml_sha256';
  v_path    text  := p ->> 'xml_path';
  v_loc     text;
  v_estado  text  := p ->> 'estado';
  v_motivo  text  := nullif(left(array_to_string(array(select jsonb_array_elements_text(coalesce(p -> 'motivos', '[]'::jsonb))), ' · '), 1000), '');
  v_id      uuid;
  v_res     text;
  v_prev    record;
  v_ver     bigint;
  v_n       integer;
  m_version constant text := 'misma clave con otro XML: revisar cuál es el real (quedan todas las versiones)';
  m_resp    constant text := 'respuesta de Hacienda repetida con otro contenido: revisar';
begin
  if v_estado is null or v_estado not in ('ok', 'revisar') then
    raise exception 'fe_ingestar: estado inválido' using errcode = '22023';
  end if;
  if v_fuente is null or v_clave is null then
    raise exception 'fe_ingestar: falta fuente o clave' using errcode = '22023';
  end if;
  if v_sha is null or v_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'fe_ingestar: falta xml_sha256' using errcode = '22023';
  end if;
  -- 258: la fila apunta al archivo de SU sha. P0001 (no 22/23): la Edge responde 500 y el script reintenta.
  if v_path is null or right(v_path, 69) <> '/' || v_sha || '.xml' then
    raise exception 'fe_ingestar: xml_path no termina en /<xml_sha256>.xml (Edge anterior a la 201)';
  end if;

  -- dos llegadas de la misma clave a la vez: la segunda espera a la primera
  perform pg_advisory_xact_lock(hashtextextended('fe:' || v_clave, 201));

  select x.id, x.location_id into v_prev from public.fe_comprobantes x where x.clave = v_clave for update;
  if found then
    insert into public.fe_comprobante_versiones (comprobante_id, xml_sha256, xml_path, fuente, lote)
    values (v_prev.id, v_sha, v_path, v_fuente, p ->> 'lote')
    on conflict (comprobante_id, xml_sha256) do nothing
    returning id into v_ver;
    if v_ver is null then
      -- mismo XML (mismo sha) otra vez: duplicado de verdad
      insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
      values (v_fuente, p ->> 'lote', v_prev.location_id, 'duplicado', v_clave, null);
      return jsonb_build_object('resultado', 'duplicado');
    end if;
    -- 257: otro XML con la misma clave. No se descarta ni se pisa: versión guardada y comprobante a revisar.
    select count(*) into v_n from public.fe_comprobante_versiones v where v.comprobante_id = v_prev.id;
    update public.fe_comprobantes x
       set estado_parseo = case when x.location_id is null then 'receptor_distinto' else 'revisar' end,
           motivo = public.fe_motivo_sumar(x.motivo, m_version)
     where x.id = v_prev.id;
    insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
    values (v_fuente, p ->> 'lote', v_prev.location_id, 'revisar', v_clave, m_version || ' (' || v_n || ' versiones)');
    return jsonb_build_object('resultado', 'revisar', 'id', v_prev.id, 'location_id', v_prev.location_id, 'versiones', v_n);
  end if;

  -- comprobante nuevo
  if not exists (select 1 from public.fe_emisores_conocidos e where e.cedula = c ->> 'emisor_cedula' and e.activo) then
    v_estado := 'revisar';
    v_motivo := public.fe_motivo_sumar(v_motivo, case when c ->> 'emisor_cedula' is null then 'sin cédula del emisor'
                                                      else 'emisor no conocido (cédula sin cargar en emisores conocidos)' end);
  end if;
  if exists (select 1 from public.fe_respuestas r where r.clave = v_clave and r.estado = 'revisar') then
    v_estado := 'revisar';
    v_motivo := public.fe_motivo_sumar(v_motivo, m_resp);
  end if;

  select r.location_id into v_loc
  from public.fe_receptores r
  where r.cedula = c ->> 'receptor_cedula' and r.activo;
  if v_loc is null then
    v_estado := 'receptor_distinto';
    v_motivo := public.fe_motivo_sumar(v_motivo, case when c ->> 'receptor_cedula' is null then 'sin cédula del receptor'
                                                      else 'cédula del receptor no configurada' end);
  end if;

  insert into public.fe_comprobantes (
    location_id, clave, tipo, version_xml, consecutivo, fecha_emision, emisor_cedula, emisor_tipo_id, emisor_nombre,
    emisor_nombre_comercial, receptor_cedula, receptor_nombre, moneda, tipo_cambio, condicion_venta, plazo_credito, medio_pago,
    total_venta_neta, total_impuesto, total_descuentos, total_otros_cargos, total_comprobante,
    ref_tipo_doc, ref_clave, ref_codigo, ref_razon, xml_path, xml_sha256, estado_parseo, motivo, fuente, recibido_en)
  values (
    v_loc, v_clave, c ->> 'tipo', c ->> 'version', c ->> 'consecutivo', (c ->> 'fecha_emision')::timestamptz,
    c ->> 'emisor_cedula', c ->> 'emisor_tipo_id', c ->> 'emisor_nombre', c ->> 'emisor_nombre_comercial',
    c ->> 'receptor_cedula', left(nullif(btrim(regexp_replace(coalesce(c ->> 'receptor_nombre', ''), '\s+', ' ', 'g')), ''), 200),
    c ->> 'moneda', coalesce((c ->> 'tipo_cambio')::numeric, 1), c ->> 'condicion_venta',
    c ->> 'plazo_credito', c ->> 'medio_pago', (c ->> 'total_venta_neta')::numeric, (c ->> 'total_impuesto')::numeric,
    (c ->> 'total_descuentos')::numeric, (c ->> 'total_otros_cargos')::numeric, (c ->> 'total_comprobante')::numeric,
    c ->> 'ref_tipo_doc', c ->> 'ref_clave', c ->> 'ref_codigo', c ->> 'ref_razon', v_path, v_sha,
    v_estado, case when v_estado = 'ok' then null else v_motivo end, v_fuente, now())
  returning id into v_id;

  insert into public.fe_comprobante_versiones (comprobante_id, xml_sha256, xml_path, fuente, lote)
  values (v_id, v_sha, v_path, v_fuente, p ->> 'lote');

  insert into public.fe_lineas (
    comprobante_id, numero_linea, cabys, codigo_comercial_tipo, codigo_comercial, detalle, cantidad, unidad,
    unidad_comercial, precio_unitario, monto_total, descuento, subtotal, impuesto_codigo, impuesto_tarifa,
    impuesto_monto, impuesto_neto, total_linea)
  select v_id, (l ->> 'numero_linea')::integer, l ->> 'cabys', l ->> 'codigo_comercial_tipo', l ->> 'codigo_comercial',
         l ->> 'detalle', (l ->> 'cantidad')::numeric, l ->> 'unidad', l ->> 'unidad_comercial',
         (l ->> 'precio_unitario')::numeric, (l ->> 'monto_total')::numeric, (l ->> 'descuento')::numeric,
         (l ->> 'subtotal')::numeric, l ->> 'impuesto_codigo', (l ->> 'impuesto_tarifa')::numeric,
         (l ->> 'impuesto_monto')::numeric, (l ->> 'impuesto_neto')::numeric, (l ->> 'total_linea')::numeric
  from jsonb_array_elements(coalesce(p -> 'lineas', '[]'::jsonb)) l;

  -- 212: InformacionReferencia (hasta 10, tal cual el XML). La Edge nueva manda `comprobante.referencias`; una anterior
  -- a la 212 solo trae la primera en ref_*: se guarda esa (orden 1). Fecha no legible → null.
  insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero, fecha_ref, razon)
  select v_id, x.o::smallint, left(nullif(btrim(x.r ->> 'tipo_doc'), ''), 5), left(nullif(btrim(x.r ->> 'codigo'), ''), 5),
         left(nullif(btrim(x.r ->> 'numero'), ''), 50), public._fe212_ts(x.r ->> 'fecha'), left(x.r ->> 'razon', 180)
    from jsonb_array_elements(case when jsonb_typeof(c -> 'referencias') = 'array' then c -> 'referencias' else '[]'::jsonb end)
         with ordinality x(r, o)
   where x.o <= 10 and jsonb_typeof(x.r) = 'object';
  get diagnostics v_n = row_count;
  if v_n = 0 and (nullif(btrim(coalesce(c ->> 'ref_clave', '')), '') is not null or nullif(btrim(coalesce(c ->> 'ref_codigo', '')), '') is not null) then
    insert into public.fe_referencias (comprobante_id, orden, tipo_doc, codigo, numero, razon)
    values (v_id, 1, left(nullif(btrim(c ->> 'ref_tipo_doc'), ''), 5), left(nullif(btrim(c ->> 'ref_codigo'), ''), 5),
            left(nullif(btrim(c ->> 'ref_clave'), ''), 50), left(c ->> 'ref_razon', 180));
  end if;

  v_res := case when v_estado = 'ok' then 'nuevo' else 'revisar' end;
  insert into public.fe_ingesta_bitacora (fuente, lote, location_id, resultado, clave, motivo)
  values (v_fuente, p ->> 'lote', v_loc, v_res, v_clave, case when v_res = 'revisar' then v_motivo end);
  return jsonb_build_object('resultado', v_res, 'id', v_id, 'location_id', v_loc);
end;
$function$;
revoke all on function public.fe_ingestar(jsonb) from public, anon, authenticated;
grant execute on function public.fe_ingestar(jsonb) to service_role;

-- ── 10. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella275$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public.fe_ingestar(jsonb)'::regprocedure) is distinct from 'f9cb617f086ed7c0ffcd83e5d62a547b'
     or (select md5(prosrc) from pg_proc where oid = 'public._fe_comprobante_genera_pendiente()'::regprocedure) is distinct from '5434675660a0efedea724e6b5526814b'
     or not exists (select 1 from pg_trigger t where t.tgname = 'trg_fe_comprobante_cuenta_receptor'
                     and t.tgrelid = 'public.fe_comprobantes'::regclass)
     or not exists (select 1 from pg_trigger t where t.tgname = 'trg_fe_comprobante_genera_pendiente'
                     and t.tgrelid = 'public.fe_comprobantes'::regclass)
     or has_function_privilege('authenticated', 'public._fe_cuenta_destino(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.fe_receptor_completar(text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.fe_receptor_completar(text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.proveedor_fe_cuenta_regla_guardar(uuid,text,text,text)', 'execute')
     or has_function_privilege('anon', 'public.proveedor_fe_cuentas(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.fe_ingestar(jsonb)', 'execute')
     or has_table_privilege('authenticated', 'public.proveedor_fe_cuenta_regla', 'insert')
     or has_table_privilege('authenticated', 'public.fe_cuenta_aplicada', 'insert')
     or has_table_privilege('anon', 'public.proveedor_fe_cuenta_regla', 'select')
     or public._fe_receptor_cuenta('SOCIEDAD FICTICIA ( cuenta  a )') is distinct from 'CUENTA A'
     or public._fe_receptor_cuenta('SIN PARENTESIS') is not null then
    raise exception '275: no quedó como se esperaba';
  end if;
end
$huella275$;

commit;
