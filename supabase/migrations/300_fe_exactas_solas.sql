-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 300 · Pago ↔ FE exacta 1 a 1: se unen solas                                          ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Decisión del dueño (21-dic, pop-up): «Se unen solas». Cuando un pago calza
--   exacto 1 a 1 con su factura electrónica (tipo «exacta» de _fe_pago_exactas, 264), la app los une sola.
--
-- MECANISMO: fe_pago_exactas_unir(local), que la pantalla llama al abrir Caja → Pendientes y el Cruce de compras EN LUGAR de
--   la lectura. Lee el cruce; si no hay nada que hacer (lo normal) lo devuelve: una lectura sola. Si hay, suelta lo que dejó de
--   ser cierto o une hasta 100, y contesta «releer» sin volver a leer: la pantalla llama otra vez. Así lo que toma dura
--   milisegundos (Caja no espera a que se relea el cruce) y un pago que Caja tiene tomado se saltea, sin esperar. Corre con el rol de quien abre, así que fe_conciliacion no cambia sus permisos. No es un trigger: Caja no pasa por acá. No es
--   pg_cron: haría falta hacerse pasar por un usuario, y habría un rato con el botón a la vista. Si la escritura falla, igual devuelve la lectura (y los avisos) con error_unir.
--   Solo une y suelta: no paga, no toca cash_movements (I5), ni montos, ni estados.
--
-- REGLAS
--   · Una factura con foto NO se une sola: ni si ya está cruzada, ni si hay una foto sin pago (o con el pago rechazado) que le
--     calza. Una factura unida a un pago no toma la foto de otro (273): unirla la descruzaría y la compra entraría dos veces al
--     inventario (la factura y la foto). Sigue a mano. Si la foto llega después de unir, la app suelta (factura_con_foto).
--   · Une: solo «exacta»; empates, varias combinaciones y pagos de varias FE siguen a mano. Origen 'exacta_auto',
--     confirmado_por NULL y confirmado_rol 'app': no se inventa una persona.
--   · Deshecha por una persona (de cualquier origen): esa FACTURA no se vuelve a unir sola nunca, con ningún pago. Se anota en
--     fe_exacta_no_sola, por factura y no por pago: editar el pago en Caja lo reemplaza por otro con id nuevo y se lleva la fila
--     de fe_pago_grupos. «No es este pago» (211) frena esa pareja. A mano sí (fe_pago_exacta_confirmar).
--   · Suelta SOLO lo que unió la app, con motivo en motivo_suelta (y sin persona), si: el pago se rechazó
--     (pago_rechazado); cambió de proveedor, local o tipo (pago_cambio); el monto ya no es el de la factura, porque se editó
--     el pago o llegó una nota antes de pagar (monto_distinto); o la factura dejó de contar (factura_no_cuenta). Una nota
--     que llega DESPUÉS de aprobado el pago no suelta: el pago cubrió la factura y la diferencia es saldo a favor (212).
--     Lo que soltó la app se puede volver a unir solo si vuelve a calzar. Lo que confirmó una persona no se toca.
--   · Pago repetido: un pago libre que calza con una factura que YA tiene otro pago sale en «pares» como «ya_unida», y el pago
--     unido como «unida_con_otro»: el aviso de «empate» de la 264 no se pierde porque el primero se haya unido solo. Una app
--     abierta de antes lee «ya_unida» como empate («Hay dos pagos iguales para esta factura»).
--   · Interruptor por local: compras_avisos_local.exactas_solas (sin fila = prendido; lo cambia solo el owner). Apagado, todo
--     queda con el botón «Confirmar» de la 264. No es fe_ajustes.cruce_exacta_auto (216): ese es global y habla de factura ↔
--     recepción, no de factura ↔ pago; sigue igual.
-- NO CAMBIA: fe_conciliacion, _fe_pago_exactas, fe_pago_exacta_confirmar, fe_pago_grupo_confirmar / _deshacer. Reemplaza con
--   guarda md5 solo fe_pago_exactas (264): suma los avisos y las dos listas; mismos permisos. Sin pg_net ni sagrados.
-- Vuelta atrás: scripts/sql/300_rollback.sql. Pruebas: scripts/sql/300_pruebas.py y 300_concurrencia.py.
-- PASE: docs/pases/PASE-300-exactas-solas.md.

begin;

-- ── 0. Guarda (R13) ─────────────────────────────────────────────────────────────────────────────────────────────────
do $guarda300$
declare f record;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '300') then
    raise exception '300: ya está en el ledger: se para sin tocar nada';
  end if;
  for f in select * from (values
      ('public.fe_conciliacion(text,integer)',        '7d8d2d4acc86b578799a6570f55d6263'),
      ('public._fe_pago_exactas(text,jsonb)',         '53d498e9b69151a7d6d368c1ff5b2863'),
      ('public.fe_pago_exactas(text,boolean)',        '5571b6d93edaba3dfbc1837debcfb825'),
      ('public.fe_pago_exacta_confirmar(uuid)',       '26fe4cc0fe72043bdc8ac5c673e14ffa'),
      ('public.fe_pago_grupo_deshacer(uuid,text)',    '29cb4a739aff1bbb27e4a7da16591da8')) x(fn, md5) loop
    if to_regprocedure(f.fn) is null
       or (select md5(regexp_replace(p.prosrc, '\s', '', 'g')) from pg_proc p where p.oid = to_regprocedure(f.fn)) is distinct from f.md5 then
      raise exception '300: % no es la esperada (md5 distinto o falta): se para sin tocar nada', f.fn;
    end if;
  end loop;
  -- (o ya con exacta_auto: la vuelta atrás lo deja así si había uniones de la app; ver el PASE §6)
  if (select replace(pg_get_constraintdef(c.oid), ', ''exacta_auto''::text', '') from pg_constraint c
       where c.conrelid = 'public.fe_pago_grupos'::regclass and c.conname = 'fe_pago_grupos_origen_chk')
     is distinct from 'CHECK (((origen IS NULL) OR (origen = ANY (ARRAY[''candidato_211''::text, ''exacta_264''::text, ''fe_servicio_272''::text]))))' then
    raise exception '300: fe_pago_grupos_origen_chk no es el de la 272: se para sin tocar nada';
  end if;
  if to_regprocedure('public.fe_pago_exactas_unir(text)') is not null then
    raise exception '300: ya existe algo de la 300: se para sin tocar nada';
  end if;
end
$guarda300$;

-- ── 1. Rastro: origen propio, sin persona; motivo de lo que soltó la app ──────────────────────────────────────────────
alter table public.fe_pago_grupos drop constraint fe_pago_grupos_origen_chk;
alter table public.fe_pago_grupos add constraint fe_pago_grupos_origen_chk
  check (origen is null or origen in ('candidato_211', 'exacta_264', 'fe_servicio_272', 'exacta_auto'));
alter table public.fe_pago_grupos alter column confirmado_por drop not null;
-- sin persona SOLO lo que unió la app (y lo que unió la app, siempre sin persona)
alter table public.fe_pago_grupos drop constraint if exists fe_pago_grupos_persona_chk;
alter table public.fe_pago_grupos add constraint fe_pago_grupos_persona_chk
  check ((confirmado_por is null) = (origen is not distinct from 'exacta_auto'));
alter table public.fe_pago_grupos add column if not exists motivo_suelta text;
alter table public.fe_pago_grupos drop constraint if exists fe_pago_grupos_motivo_chk;
alter table public.fe_pago_grupos add constraint fe_pago_grupos_motivo_chk
  check (motivo_suelta is null or (origen is not distinct from 'exacta_auto' and not vigente and deshecho_por is null
                                   and motivo_suelta in ('pago_rechazado', 'pago_cambio', 'monto_distinto', 'factura_no_cuenta', 'factura_con_foto')));
comment on column public.fe_pago_grupos.motivo_suelta is
  'Mig 300. Por qué la app soltó una unión que había hecho ella (origen exacta_auto). NULL en una fila no vigente = la deshizo una persona (ver fe_exacta_no_sola).';

-- ── 1b. Facturas que una persona separó de su pago: nunca más solas ───────────────────────────────────────────────────
create table if not exists public.fe_exacta_no_sola (
  comprobante_id uuid        primary key references public.fe_comprobantes (id),
  por            uuid,
  en             timestamptz not null default now()
);
alter table public.fe_exacta_no_sola enable row level security;   -- sin políticas ni permisos: la leen y escriben solo las funciones de la 300
revoke all on table public.fe_exacta_no_sola from public, anon, authenticated;
comment on table public.fe_exacta_no_sola is
  'Mig 300. Facturas cuya unión con un pago deshizo una persona: la app no las vuelve a unir sola (a mano sí). Por factura, porque la fila de fe_pago_grupos se borra con el pago (y editar un pago en Caja lo reemplaza). La llena el disparador de fe_pago_grupos.';
create function public._fe_exacta_no_sola_anotar()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
begin
  insert into public.fe_exacta_no_sola (comprobante_id, por) values (new.comprobante_id, new.deshecho_por) on conflict (comprobante_id) do nothing;
  return null;
end;
$function$;
revoke all on function public._fe_exacta_no_sola_anotar() from public, anon, authenticated;
create trigger trg_fe_pago_grupos_no_sola after update of vigente on public.fe_pago_grupos
  for each row when (old.vigente and not new.vigente and new.motivo_suelta is null)
  execute function public._fe_exacta_no_sola_anotar();
-- las que ya estaban deshechas
insert into public.fe_exacta_no_sola (comprobante_id, por, en)
select distinct on (g.comprobante_id) g.comprobante_id, g.deshecho_por, g.deshecho_en from public.fe_pago_grupos g
 where not g.vigente and g.motivo_suelta is null order by g.comprobante_id, g.id
on conflict (comprobante_id) do nothing;

-- ── 2. Interruptor por local ─────────────────────────────────────────────────────────────────────────────────────────
alter table public.compras_avisos_local add column if not exists exactas_solas boolean not null default true;
grant insert (exactas_solas), update (exactas_solas) on table public.compras_avisos_local to authenticated;   -- la RLS deja solo al owner
comment on column public.compras_avisos_local.exactas_solas is
  'Mig 300. true (o sin fila): la app une sola cada pago con su factura electrónica exacta 1 a 1 en ese local. false: se confirma a mano (264). No tiene que ver con fe_ajustes.cruce_exacta_auto (216, factura ↔ recepción). Lo cambia solo el owner.';

-- ── 2b. Facturas con foto (interna, solo lectura) ─────────────────────────────────────────────────────────────────────
-- Factura ↔ foto: las cruzadas (o por confirmar) y las que calzarían con una foto sin pago vivo (misma regla 2 de la 216: cédula,
-- moneda, margen y ventana). La foto de OTRO pago vivo no cuenta: es otro pago (273) y sale en los avisos.
create function public._fe_exactas_con_foto(p_conc jsonb)
returns table (comprobante uuid, foto_movimiento uuid)
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  with r as materialized (
    select (x ->> 'movimiento')::uuid as mov, coalesce(x ->> 'comprobante_id', x ->> 'exacta_de')::uuid as cid, x ->> 'location_id' as loc,
           regexp_replace(coalesce(x ->> 'cedula', ''), '\D', '', 'g') as ced, x ->> 'moneda' as mon, (x ->> 'total')::numeric as total,
           (x ->> 'fecha')::date as f, coalesce((x ->> 'dias_limite')::integer, 15) as antes,
           x ->> 'movimiento' is null or x ->> 'pago_estado' = 'rechazado' as sin_pago
      from jsonb_array_elements(coalesce(p_conc -> 'recepciones', '[]'::jsonb)) x
  )
  select r.cid, r.mov from r where r.cid is not null
  union all
  -- leyendo un local solo, el cruce no lista las fotos sin pago (no tienen local), pero la factura cruzada trae su foto
  select (e ->> 'id')::uuid, d.linked_movement_id
    from jsonb_array_elements(coalesce(p_conc -> 'comprobantes', '[]'::jsonb)) e
    join public.documents d on d.id = (e ->> 'document_id')::uuid
  union all
  select (e ->> 'id')::uuid, r.mov
    from jsonb_array_elements(coalesce(p_conc -> 'comprobantes', '[]'::jsonb)) e
    join r on r.cid is null and r.sin_pago and r.ced <> '' and r.ced = regexp_replace(coalesce(e ->> 'emisor_cedula', ''), '\D', '', 'g')
          and r.mon = e ->> 'moneda' and (r.loc is null or r.loc = e ->> 'location_id')
          and abs(r.total - (e ->> 'esperado')::numeric) <= (e ->> 'margen')::numeric
          and r.f between (e ->> 'fecha_emision')::date - r.antes and (e ->> 'vence')::date
   where e ->> 'tipo' in ('factura', 'tiquete', 'factura_compra');
$function$;
revoke all on function public._fe_exactas_con_foto(jsonb) from public, anon, authenticated;
comment on function public._fe_exactas_con_foto(jsonb) is
  'Mig 300. Facturas cruzadas con una foto de la Bandeja o que calzan con una foto sin pago vivo: la app no las une sola con un pago sin foto (la compra entraría dos veces al inventario). Interna, solo lectura.';

-- ── 3. Qué uniones de la app dejaron de ser ciertas (interna, solo lectura) ───────────────────────────────────────────
create function public._fe_exactas_por_soltar(p_local text, p_conc jsonb)
returns table (grupo bigint, movimiento uuid, motivo text)
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  with f as materialized (
    select (e ->> 'id')::uuid as id, e ->> 'estado' as estado, (e ->> 'esperado')::numeric as esperado, e -> 'notas' as notas
      from jsonb_array_elements(coalesce(p_conc -> 'comprobantes', '[]'::jsonb)) e
     where e ->> 'tipo' in ('factura', 'tiquete', 'factura_compra')
  ),
  cf as materialized (
    select * from public._fe_exactas_con_foto(p_conc) x
     -- por la clave de la foto, un pago vivo distinto: es otro pago de la misma factura; avisa («ya_unida»), no suelta
     where not exists (select 1 from public.cash_movements o where o.id = x.foto_movimiento and o.status is distinct from 'rechazado')
  )
  select g.id, g.cash_movement_id, y.motivo
    from public.fe_pago_grupos g
    join public.cash_movements m on m.id = g.cash_movement_id
    join public.fe_comprobantes c on c.id = g.comprobante_id
    left join public.fe_clasificaciones k on k.comprobante_id = c.id and k.vigente
    left join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo
    left join f on f.id = g.comprobante_id   -- sin fila = fuera de los 120 días: el monto ya no se compara
   cross join lateral (
      select abs(case when c.moneda = 'USD' then m.amount_usd else m.amount_crc end) as monto,
             -- las notas que llegaron después de unir Y de pagar no cuentan: ese pago cubrió la factura (saldo a favor, 212)
             f.esperado - coalesce((
               select sum(case when n ->> 'efecto' in ('sustituye', 'sin_efecto') then 0
                               when n ->> 'tipo' = 'nota_credito' then -(n ->> 'total')::numeric else (n ->> 'total')::numeric end)
                 from jsonb_array_elements(coalesce(f.notas, '[]'::jsonb)) n
                where m.status = 'aprobado'
                  and (n ->> 'recibido_en')::timestamptz > greatest(g.confirmado_en, coalesce(m.approved_at, g.confirmado_en))), 0) as esperado
    ) x
   cross join lateral (
      select case
        when m.status = 'rechazado' then 'pago_rechazado'
        when m.location_id is distinct from g.location_id or m.supplier_id is null or ep.supplier_id is distinct from m.supplier_id
             or m.movement_type::text not in ('egreso_mercaderia', 'egreso_operativo') then 'pago_cambio'
        when c.estado_parseo <> 'ok' or coalesce(k.clase, 'normal') in ('otra_empresa', 'personal')
             or coalesce(case when k.clase = 'otro_local' then k.location_destino end, c.location_id) is distinct from g.location_id
             or f.estado in ('descartada', 'excluida', 'rechazada_hacienda')
             or exists (select 1 from public.fe_respuestas r where r.clave = c.clave and r.mensaje = 'rechazado') then 'factura_no_cuenta'
        when f.id is not null and (x.monto is null or abs(x.monto - x.esperado) > case when c.moneda = 'CRC' then 1 else 0.01 end)
             then 'monto_distinto'
        when exists (select 1 from cf where cf.comprobante = g.comprobante_id and cf.foto_movimiento is distinct from g.cash_movement_id) then 'factura_con_foto'
      end as motivo) y
   where g.vigente and g.origen = 'exacta_auto' and y.motivo is not null
     and (p_local is null or g.location_id = p_local) and g.location_id = any ((select public.mis_locales_estricto())::text[])   -- una vez, no por fila
   order by g.id;
$function$;
revoke all on function public._fe_exactas_por_soltar(text, jsonb) from public, anon, authenticated;
comment on function public._fe_exactas_por_soltar(text, jsonb) is
  'Mig 300. Uniones hechas por la app (exacta_auto, vigentes) que dejaron de ser ciertas, con el motivo. p_conc = fe_conciliacion(local, 120). Interna, solo lectura.';

-- ── 4. Qué parejas une la app (interna, solo lectura) ─────────────────────────────────────────────────────────────────
create function public._fe_exactas_por_unir(p_local text, p_conc jsonb)
returns table (movimiento uuid, comprobante uuid, location_id text, moneda text, monto numeric)
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  with x as materialized (select * from public._fe_pago_exactas(p_local, p_conc)),   -- una vez cada una, no por fila (R39)
       cf as materialized (select comprobante from public._fe_exactas_con_foto(p_conc))
  select x.movimiento, x.comprobante, x.location_id, x.moneda, x.monto
    from x
   where x.tipo = 'exacta'
     and public.puede_ver_local_estricto(x.location_id)
     and coalesce((select a.exactas_solas from public.compras_avisos_local a where a.location_id = x.location_id), true)
     and not exists (select 1 from cf where cf.comprobante = x.comprobante)
     -- la separó una persona, o contestó «No es este pago» (211): nunca más sola
     and not exists (select 1 from public.fe_exacta_no_sola n where n.comprobante_id = x.comprobante)
     and not exists (select 1 from public.fe_servicio_pago_descartes d where d.cash_movement_id = x.movimiento and d.comprobante_id = x.comprobante)
   order by x.movimiento;
$function$;
revoke all on function public._fe_exactas_por_unir(text, jsonb) from public, anon, authenticated;
comment on function public._fe_exactas_por_unir(text, jsonb) is
  'Mig 300. Parejas «exacta» (264) que la app une sola: local visible con el interruptor prendido y sin foto y que ninguna persona deshizo ni descartó. Interna, solo lectura.';

-- ── 5. Lo que ve la pantalla (interna, solo lectura) ──────────────────────────────────────────────────────────────────
-- → { pares: [ los de la 264 + «ya_unida» / «unida_con_otro» con otro_* ], grupos_app: [...], soltadas: [...] }
create function public._fe_pago_exactas_json(p_local text, p_conc jsonb)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  with loc as materialized (
    select array(select l from unnest(public.mis_locales()) l where p_local is null or l = p_local) as ids
  ),
  pe as materialized (select * from public._fe_pago_exactas(p_local, p_conc)),
  f as materialized (
    select (e ->> 'id')::uuid as id, e ->> 'moneda' as mon, (e ->> 'esperado')::numeric as esp, (e ->> 'fecha_emision')::date as fem
      from jsonb_array_elements(coalesce(p_conc -> 'comprobantes', '[]'::jsonb)) e
     where e ->> 'tipo' in ('factura', 'tiquete', 'factura_compra')
  ),
  rb as materialized (   -- pago ↔ factura por la foto
    select distinct (x ->> 'movimiento')::uuid as mov, (x ->> 'comprobante_id')::uuid as cid
      from jsonb_array_elements(coalesce(p_conc -> 'recepciones', '[]'::jsonb)) x
     where x ->> 'movimiento' is not null and x ->> 'comprobante_id' is not null
  ),
  -- a = facturas con un pago unido (de cualquier origen; un pago rechazado no cuenta)
  a as materialized (
    select g.id as gid, m.id as mov, g.comprobante_id as cid, m.location_id as loc, m.supplier_id as sup, m.status, f.mon, f.esp, f.fem,
           (m.created_at at time zone 'America/Costa_Rica')::date as fp,
           abs(case when f.mon = 'USD' then m.amount_usd else m.amount_crc end) as monto
      from public.fe_pago_grupos g
      join f on f.id = g.comprobante_id
      join public.cash_movements m on m.id = g.cash_movement_id
     where g.vigente and m.status is distinct from 'rechazado' and m.location_id = any ((select ids from loc)::text[])
  ),
  -- b = pagos libres sin pareja propia (con foto de factura también: si es del mismo comprobante, es otro pago suyo)
  b as materialized (
    select m.id as mov, m.location_id as loc, m.supplier_id as sup, m.status, abs(m.amount_crc) as crc, abs(m.amount_usd) as usd,
           (m.created_at at time zone 'America/Costa_Rica')::date as fp
      from public.cash_movements m
     where m.status is distinct from 'rechazado' and m.supplier_id is not null
       and m.movement_type::text in ('egreso_mercaderia', 'egreso_operativo')
       and m.location_id = any ((select ids from loc)::text[])
       and m.created_at >= (((now() at time zone 'America/Costa_Rica')::date - 130)::timestamp) at time zone 'America/Costa_Rica'
       and not exists (select 1 from public.fe_pago_grupos g where g.vigente and g.cash_movement_id = m.id)
       and not exists (select 1 from pe where pe.movimiento = m.id)
  ),
  ba as (
    -- la MISMA factura por la foto (con cualquier monto)
    select b.*, a.gid, a.cid, a.mov as a_mov, a.status as a_status, a.fp as a_fp, a.monto as a_monto, a.mon, a.esp, a.fem, true as misma_foto
      from b join rb on rb.mov = b.mov join a on a.cid = rb.cid and a.mov <> b.mov and a.loc = b.loc
    union all
    -- mismo proveedor y el mismo monto que el pago unido o que la factura, a 7 días o menos de cualquiera de los dos
    select b.*, a.gid, a.cid, a.mov, a.status, a.fp, a.monto, a.mon, a.esp, a.fem, false
      from b join a on a.loc = b.loc and a.sup = b.sup and a.mov <> b.mov
     where case when a.mon = 'USD' then b.usd else b.crc end > 0
       and least(abs(case when a.mon = 'USD' then b.usd else b.crc end - a.monto), abs(case when a.mon = 'USD' then b.usd else b.crc end - a.esp))
           <= case when a.mon = 'CRC' then 1 else 0.01 end
       and least(abs(b.fp - a.fem), abs(b.fp - a.fp)) <= 7
       and not exists (select 1 from rb where rb.mov = b.mov)   -- su foto ya cruzó con una factura
       and not exists (select 1 from public.caja_pago_repetido_ok o   -- «Sí, es otro pago» (266)
                        where o.mov_a = least(b.mov, a.mov) and o.mov_b = greatest(b.mov, a.mov))
  ),
  rep as materialized (
    select distinct on (ba.mov) ba.*, case when ba.mon = 'USD' then ba.usd else ba.crc end as monto
      from ba
     order by ba.mov, ba.misma_foto desc, abs(ba.fp - ba.fem), ba.gid
  ),
  ua as (   -- el pago unido: con el más viejo de los otros
    select distinct on (r.a_mov) r.*, count(*) over (partition by r.a_mov) as n from rep r order by r.a_mov, r.fp, r.mov
  ),
  pares as (
    select x.fecha_pago as orden, x.movimiento as mov,
           jsonb_build_object('movimiento', x.movimiento, 'comprobante', x.comprobante, 'location_id', x.location_id,
                              'moneda', x.moneda, 'monto', x.monto, 'esperado', x.esperado, 'dias', x.dias,
                              'fecha_pago', x.fecha_pago, 'fecha_fe', x.fecha_fe, 'tipo', x.tipo, 'n_pagos', x.n_pagos) as j
      from pe x
    union all
    select r.fp, r.mov,
           jsonb_build_object('movimiento', r.mov, 'comprobante', r.cid, 'location_id', r.loc, 'moneda', r.mon, 'monto', r.monto,
                              'esperado', r.esp, 'dias', abs(r.fp - r.fem), 'fecha_pago', r.fp, 'fecha_fe', r.fem, 'tipo', 'ya_unida',
                              'n_pagos', 1 + count(*) over (partition by r.a_mov),
                              'otro_movimiento', r.a_mov, 'otro_fecha', r.a_fp, 'otro_monto', r.a_monto, 'otro_estado', r.a_status)
      from rep r
    union all
    select u.a_fp, u.a_mov,
           jsonb_build_object('movimiento', u.a_mov, 'comprobante', u.cid, 'location_id', u.loc, 'moneda', u.mon, 'monto', u.a_monto,
                              'esperado', u.esp, 'dias', abs(u.a_fp - u.fem), 'fecha_pago', u.a_fp, 'fecha_fe', u.fem, 'tipo', 'unida_con_otro',
                              'n_pagos', 1 + u.n,
                              'otro_movimiento', u.mov, 'otro_fecha', u.fp, 'otro_monto', u.monto, 'otro_estado', u.status)
      from ua u
  )
  select jsonb_build_object(
    'pares', coalesce((select jsonb_agg(p.j order by p.orden, p.mov) from pares p), '[]'::jsonb),
    'grupos_app', coalesce((
      select jsonb_agg(jsonb_build_object('movimiento', g.cash_movement_id, 'comprobante', g.comprobante_id, 'en', g.confirmado_en) order by g.id)
        from public.fe_pago_grupos g
       where g.vigente and g.origen = 'exacta_auto' and g.location_id = any ((select ids from loc)::text[])), '[]'::jsonb),
    -- lo que la app soltó y sigue sin factura (pendiente, o soltado hace 30 días o menos)
    'soltadas', coalesce((
      select jsonb_agg(jsonb_build_object('movimiento', s.mov, 'comprobante', s.cid, 'motivo', s.motivo_suelta, 'en', s.deshecho_en,
                                          'moneda', s.moneda, 'monto', s.monto, 'esperado', s.esp, 'pago_estado', s.status) order by s.id)
        from (select distinct on (g.cash_movement_id) g.id, g.cash_movement_id as mov, g.comprobante_id as cid, g.motivo_suelta, g.deshecho_en,
                     m.status, c.moneda, f.esp, abs(case when c.moneda = 'USD' then m.amount_usd else m.amount_crc end) as monto
                from public.fe_pago_grupos g
                join public.cash_movements m on m.id = g.cash_movement_id
                join public.fe_comprobantes c on c.id = g.comprobante_id
                left join f on f.id = c.id
               where not g.vigente and g.motivo_suelta is not null and m.status is distinct from 'rechazado'
                 and g.location_id = any ((select ids from loc)::text[]) and m.location_id = any ((select ids from loc)::text[])
                 and (m.status = 'pendiente' or g.deshecho_en > now() - interval '30 days')
                 and not exists (select 1 from public.fe_pago_grupos v where v.vigente and v.cash_movement_id = m.id)
                 and not exists (select 1 from rb where rb.mov = m.id)
               order by g.cash_movement_id, g.id desc) s), '[]'::jsonb));
$function$;
revoke all on function public._fe_pago_exactas_json(text, jsonb) from public, anon, authenticated;
comment on function public._fe_pago_exactas_json(text, jsonb) is
  'Mig 300. Arma { pares, grupos_app, soltadas } para fe_pago_exactas y fe_pago_exactas_unir a partir del cruce ya leído. pares: los de la 264 más «ya_unida» (pago libre que calza con una factura que ya tiene otro pago) y «unida_con_otro» (el pago unido, cuando hay otro igual). Interna, solo lectura.';

-- ── 6. fe_pago_exactas (264): la misma lectura, con los avisos ────────────────────────────────────────────────────────
create or replace function public.fe_pago_exactas(p_local text default null, p_con_cruce boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  v_rol  text := public._fe_rol_compras();
  v_conc jsonb;
  v_res  jsonb;
begin
  if v_rol is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 120);
  v_res := public._fe_pago_exactas_json(p_local, v_conc);   -- 300
  if coalesce(p_con_cruce, false) then
    v_res := v_res || jsonb_build_object('cruce', v_conc);
  end if;
  return v_res;
end;
$function$;
comment on function public.fe_pago_exactas(text, boolean) is
  'Mig 264 + 300. { pares: [ { movimiento, comprobante, location_id, moneda, monto, esperado, dias, fecha_pago, fecha_fe, tipo (exacta | empate | ya_unida | unida_con_otro), n_pagos, otro_* } ], grupos_app, soltadas, cruce? }. Owner, contador y manager de su local. Solo lectura: la que une es fe_pago_exactas_unir.';

-- ── 7. fe_pago_exactas_unir: suelta, une o devuelve la lectura al día ──────────────────────────
create function public.fe_pago_exactas_unir(p_local text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
set lock_timeout = '1s'
as $function$
declare
  c_candado constant bigint := hashtextextended('fe-exactas-solas', 300);
  v_conc  jsonb;
  v_soltar jsonb;
  v_unir  jsonb;
  v_unidas integer := 0;
  v_soltadas integer := 0;
  v_error text;
  v_n     integer;
  r       record;
begin
  if public._fe_rol_compras() is null then
    raise exception 'Solo owner, contador y manager ven el cruce de compras' using errcode = '42501';
  end if;
  if p_local is not null and not public._fe_puede_local(p_local) then
    raise exception 'Ese local no es tuyo' using errcode = '42501';
  end if;
  v_conc := public.fe_conciliacion(p_local, 120);
  begin
    -- lo pesado (qué hacer) se calcula antes de tomar ninguna fila
    select jsonb_agg(x) into v_soltar from (select * from public._fe_exactas_por_soltar(p_local, v_conc) limit 100) x;
    if v_soltar is null then   -- si hay que soltar, las parejas van a cambiar: se unen en la próxima llamada
      select jsonb_agg(x) into v_unir from (select * from public._fe_exactas_por_unir(p_local, v_conc) limit 100) x;
    end if;
    if v_soltar is not null or v_unir is not null then
      -- una corrida a la vez; si hubo que esperar, lo leído ya es viejo: se vuelve a llamar
      if not pg_try_advisory_xact_lock(c_candado) then
        perform pg_advisory_xact_lock(c_candado);
        return jsonb_build_object('releer', true, 'unidas', 0, 'soltadas_ahora', 0);
      end if;
      -- cada fila tomada dura lo que tarda este bucle (no se relee el cruce). Nada espera a Caja: skip locked
      for r in select x.grupo, x.movimiento, x.motivo from jsonb_to_recordset(coalesce(v_soltar, '[]')) x(grupo bigint, movimiento uuid, motivo text) loop
        -- el candado de confirmar y deshacer (207, 264): si alguien está con ese pago, queda para la próxima
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-pago:' || r.movimiento::text, 207));
        perform 1 from public.fe_pago_grupos g where g.id = r.grupo and g.vigente for update skip locked;
        continue when not found;
        update public.fe_pago_grupos g set vigente = false, deshecho_en = now(), motivo_suelta = r.motivo where g.id = r.grupo;
        v_soltadas := v_soltadas + 1;
      end loop;
      for r in select x.* from jsonb_to_recordset(coalesce(v_unir, '[]')) x(movimiento uuid, comprobante uuid, location_id text, moneda text, monto numeric) loop
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-pago:' || r.movimiento::text, 207));
        continue when not pg_try_advisory_xact_lock(hashtextextended('fe-comp:' || r.comprobante::text, 264));
        -- lo mismo que toma la FK del insert, pero sin esperar: si Caja lo está borrando o cambiando, se saltea
        perform 1 from public.cash_movements m where m.id = r.movimiento for key share skip locked;
        continue when not found;
        begin
          -- con el candado puesto, todo de nuevo contra lo que hay AHORA (lo leído puede tener un segundo)
          insert into public.fe_pago_grupos (cash_movement_id, comprobante_id, location_id, confirmado_por, confirmado_rol, nota, origen)
          select m.id, c.id, m.location_id, null, 'app', 'La unió la app: pareja exacta 1 a 1 (mig 300)', 'exacta_auto'
            from public.cash_movements m
            join public.fe_comprobantes c on c.id = r.comprobante
            join public.fe_emisor_proveedor ep on ep.cedula = c.emisor_cedula and ep.activo and ep.supplier_id = m.supplier_id
           where m.id = r.movimiento and m.status is distinct from 'rechazado' and m.location_id = r.location_id
             and abs(case when r.moneda = 'USD' then m.amount_usd else m.amount_crc end) = r.monto
             and not exists (select 1 from public.fe_pago_grupos g where g.vigente and (g.cash_movement_id = m.id or g.comprobante_id = c.id))
             and not exists (select 1 from public.fe_exacta_no_sola n where n.comprobante_id = c.id);
          get diagnostics v_n = row_count;
          v_unidas := v_unidas + v_n;
        exception when unique_violation or foreign_key_violation then
          null;   -- otro la unió en este instante: queda como está
        end;
      end loop;
      if v_soltadas + v_unidas > 0 then
        return jsonb_build_object('releer', true, 'unidas', v_unidas, 'soltadas_ahora', v_soltadas);
      end if;
    end if;
  exception when others then
    -- la pantalla no se queda sin cruce ni sin avisos porque no se pudo escribir (se deshace lo de este bloque)
    v_error := sqlstate; v_unidas := 0; v_soltadas := 0;
    v_conc := public.fe_conciliacion(p_local, 120);
  end;
  return public._fe_pago_exactas_json(p_local, v_conc)
         || jsonb_build_object('cruce', v_conc, 'unidas', 0, 'soltadas_ahora', 0, 'error_unir', v_error);
end;
$function$;
revoke all on function public.fe_pago_exactas_unir(text) from public, anon, authenticated;
grant execute on function public.fe_pago_exactas_unir(text) to authenticated;
comment on function public.fe_pago_exactas_unir(text) is
  'Mig 300. La que llaman Caja → Pendientes y el Cruce al abrir: si no hay nada que hacer, devuelve lo mismo que fe_pago_exactas con el cruce, más error_unir. Si hay, suelta las uniones de la app que dejaron de ser ciertas o une hasta 100 pagos con su factura exacta 1 a 1 (origen exacta_auto, sin persona) y devuelve { releer: true, unidas, soltadas_ahora }: hay que llamarla otra vez. No cambia ningún pago. Idempotente. Owner, contador y manager; escribe solo en locales asignados.';

-- ── 8. Huella ─────────────────────────────────────────────────────────────────────────────────────────────────────────
do $huella300$
declare f text;
begin
  foreach f in array array['public._fe_exactas_por_soltar(text,jsonb)', 'public._fe_exactas_por_unir(text,jsonb)', 'public._fe_pago_exactas_json(text,jsonb)',
                           'public._fe_exactas_con_foto(jsonb)', 'public._fe_exacta_no_sola_anotar()'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception '300: % quedó abierta', f;
    end if;
  end loop;
  foreach f in array array['public.fe_pago_exactas(text,boolean)', 'public.fe_pago_exactas_unir(text)'] loop
    if has_function_privilege('anon', f, 'execute') or not has_function_privilege('authenticated', f, 'execute') then
      raise exception '300: % quedó con otros permisos', f;
    end if;
  end loop;
end
$huella300$;

commit;
