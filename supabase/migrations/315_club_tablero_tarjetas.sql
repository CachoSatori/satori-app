-- 315 (bloque operacion4) · Club → Resultados, fase 2: «lo que dejó» incluye las mesas que llegaron con tarjeta.
--
-- El #661 encontró que club_tablero_mes (160) cruza con el PoS solo socios, cupones y canjes. Las tarjetas de papel, que son
-- toda la gente que mandan los anfitriones y el equipo, quedaban afuera: el dueño no podía saber si dejan plata.
--
-- ── QUÉ HACE ──────────────────────────────────────────────────────────────────────────────────
--  1. _club_registros_facturas(local, ini, fin), NUEVA e interna: cada registro del Club (socio, tarjeta, cupón, canje) con sus
--     facturas CERRADAS. No inventa un cruce: usa club_cruce_facturas (con la factura elegida a mano en Excepciones, si hay) y
--     suma lo que la 284/306 ya da por registrado por estar en la misma mesa a la misma hora con el descuento del Club
--     (_pos_descuentos_cruce_nucleo): el que pagó aparte. La tarjeta se puede cargar hasta 3 días después (174): por eso mira
--     4 días más allá del mes; el mes lo decide la factura.
--  2. club_tablero_mes: las facturas con tarjeta entran a la venta respaldada, al descuento estimado y a las cortesías.
--     Nuevo «mesas»: N personas y ₡X de las MISMAS facturas, repartidos por de quién es la mesa (anfitriones, equipo, socios,
--     canjes; una factura, un solo dueño), y aparte lo que quedó sin medir. Personas = las del PoS; si el PoS no las trae en
--     ninguna factura del registro, las que anotó la caja.
--     El costo deja de sumar los canjes de la carga inicial (noviembre): van aparte en canjes_viejos.
--     La venta es la de siempre: cobrada = neta − regalía. El descuento ya está en el precio de cada línea: no se resta otra vez.
--     Más rápida: usa el índice de fecha, lee las líneas una vez y no recalcula el cambio de lista tres veces por línea.
--  3. club_invitaciones_grupales_mes (290): «cuántas de estas facturas ya están en la venta respaldada» usa la misma función
--     interna. Si no, una mesa con tarjeta se habría contado dos veces.
--
-- ── LO QUE NO TOCA ────────────────────────────────────────────────────────────────────────────
--  · Permisos (owner, manager de sus locales y contador), local estricto y rastro en club_auditoria: iguales. Solo totales.
--  · Ningún dato: ni movimientos, ni saldos, ni créditos, ni cash_movements (I5), ni cierres, ni sagrados. Sin pg_net.
--  · «Facturas con socio y sin socio», el pasivo y la regalía conservan su definición.
--
-- Guarda: aborta si algo de lo que reemplaza no es exactamente lo de hoy (md5, igual en prod y staging el 24-dic).
-- Vuelta atrás: scripts/sql/315_rollback.sql. Pruebas: scripts/sql/315_pruebas.sql (+ .py), en transacción descartada.
begin;
set local lock_timeout = '10s';

do $guarda315$
declare v text;
begin
  if exists (select 1 from supabase_migrations.schema_migrations where version = '315') then
    raise exception '315: ya está en el ledger: se para sin tocar nada';
  end if;
  if to_regprocedure('public._club_registros_facturas(text,timestamp with time zone,timestamp with time zone)') is not null then
    raise exception '315: _club_registros_facturas ya existe: se para sin tocar nada';
  end if;
  if to_regprocedure('public.club_cruce_facturas(text,jsonb,text)') is null
     or to_regprocedure('public._pos_descuentos_cruce_nucleo(text,date,date,text)') is null
     or to_regclass('public.club_cruces_manuales') is null then
    raise exception '315: falta el cruce (150) o la 306: se para sin tocar nada';
  end if;
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_tablero_mes(date,text)',               'bfd74779a45b22ee56958c43be50fdc4'),
      ('public.club_invitaciones_grupales_mes(date,text)', 'f076c373bb24d57c82de0536425c93b1')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella;
  if v is not null then
    raise exception '315: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda315$;

-- ── 1. Cada registro del Club con sus facturas (interna) ────────────────────────────────────────────────────────────
create function public._club_registros_facturas(p_location text, p_ini timestamptz, p_fin timestamptz)
returns table (motivo text, registro_id uuid, visita text, en timestamptz, personas integer, equipo boolean,
               ticket_id uuid, orden bigint, pax_reg bigint)
language sql
stable
security definer
set search_path = public, pg_temp
rows 200
as $function$
  with re as materialized (
    select 'socio'::text as motivo, v.id, v.visita_clave as visita,
           coalesce((v.pos_ref->>'hora_factura')::timestamptz, v.registrada_en) as en,
           null::integer as personas, false as equipo, public.club_cruce_facturas(v.location_id, v.pos_ref, null) as ids
      from public.club_visitas_socio v
     where v.location_id = p_location
       and v.registrada_en >= p_ini - interval '1 day' and v.registrada_en < p_fin + interval '4 days'
    union all
    select case when m.tipo = 'canje' then 'canje' when m.cupon_id is not null then 'cupon' else 'tarjeta' end, m.id, m.visita_clave,
           coalesce((m.pos_ref->>'hora_factura')::timestamptz, m.fecha_visita),
           case when m.tipo = 'tarjeta' then m.personas end, mi.tipo = 'equipo',
           case when cm_t.id is not null then array[cm_t.id] else public.club_cruce_facturas(p_location, m.pos_ref, m.factura_pos) end
      from public.club_movimientos m
      join public.club_miembros mi on mi.id = m.miembro_id
      left join public.club_cruces_manuales cm on cm.movimiento_id = m.id
      left join public.pos_ndf_tickets cm_t on cm_t.local = p_location and cm_t.numero_factura = cm.numero_factura
     where m.location_id = p_location and m.origen = 'app' and m.tipo in ('tarjeta', 'canje')
       and m.fecha_visita >= p_ini - interval '1 day' and m.fecha_visita < p_fin + interval '4 days'),
  -- 284/306: las facturas con descuento que el aviso de Caja ya da por registradas con ese registro (sin registros, no se llama)
  me as materialized (
    select c.registro_id, c.ticket_id
      from public._pos_descuentos_cruce_nucleo(p_location, (p_ini at time zone 'America/Costa_Rica')::date - 1,
                                               (p_fin at time zone 'America/Costa_Rica')::date, null) c
     where c.registro in ('club_tarjeta', 'club_socio') and exists (select 1 from re)),
  -- solo cerradas: una anulada (o elegida a mano y después anulada) deja el registro sin factura
  fa as (
    select x.id, t.id as tid, coalesce(t.pax, 0) as pax,
           row_number() over (partition by x.id order by min(x.o), t.fecha_registra, t.numero_factura) as orden
      from (select re.id, i.tid, i.o from re cross join lateral unnest(re.ids) with ordinality i(tid, o)
            union all
            select me.registro_id, me.ticket_id, 1000 from me) x
      join public.pos_ndf_tickets t on t.id = x.tid and t.local = p_location and t.estado = 'C'
     group by x.id, t.id)
  select re.motivo, re.id, re.visita, re.en, re.personas, re.equipo, fa.tid, fa.orden, sum(fa.pax) over (partition by re.id)
    from re left join fa on fa.id = re.id
$function$;
revoke all on function public._club_registros_facturas(text, timestamptz, timestamptz) from public, anon, authenticated, service_role;
comment on function public._club_registros_facturas(text, timestamptz, timestamptz) is
  '315: interna. Registros del Club (socio, tarjeta, cupón, canje) de ± unos días del período con sus facturas cerradas: una fila por registro y factura; sin factura, una con ticket_id null. La usan club_tablero_mes y club_invitaciones_grupales_mes.';

-- ── 2. El Tablero ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.club_tablero_mes(p_mes date, p_location text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = public, pg_temp
AS $function$
declare
  v_rol   public.user_role := public.get_my_role();
  v_cfg   public.club_config%rowtype;
  v_mes   date;
  v_ini   timestamptz;
  v_fin   timestamptz;
  v_corte date := date_trunc('month', (now() at time zone 'America/Costa_Rica'))::date;
  r       jsonb;
begin
  -- Rol primero (antes de decir si el local existe). get_my_role() es null sin sesión o con la cuenta inactiva.
  if v_rol is null or v_rol not in ('owner','manager','contador') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  if p_mes is null then
    raise exception 'Mes no válido' using errcode = 'P0001';
  end if;
  p_location := public.club_local(p_location, false);   -- LC-ML: el local sale de datos (club_config)
  if not public.club_puede_ver_local(p_location) then        -- 091: el manager ve solo sus locales
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select * into v_cfg from public.club_config c where c.location_id = p_location;
  v_mes := date_trunc('month', p_mes)::date;
  v_ini := v_mes::timestamp at time zone 'America/Costa_Rica';
  v_fin := (v_mes + interval '1 month')::timestamp at time zone 'America/Costa_Rica';

  perform public.club_auditar('ver_tablero', 'club_tablero_mes', null, null,
    jsonb_build_object('mes', to_char(v_mes, 'YYYY-MM'), 'local', p_location));

  with
  -- Facturas cerradas del mes en el local (hora CR)
  tk as (
    select t.id, coalesce(t.pax, 0) as pax, coalesce(t.regalia_crc, 0) as regalia,
           coalesce(t.fecha_registra, t.fecha_cierra) as f
      from public.pos_ndf_tickets t
     where t.local = p_location and t.estado = 'C'
       -- 315: igual que coalesce(fecha_registra, fecha_cierra), escrito para que use el índice (antes recorría todas)
       and ((t.fecha_registra >= v_ini and t.fecha_registra < v_fin)
            or (t.fecha_registra is null and t.fecha_cierra >= v_ini and t.fecha_cierra < v_fin))),
  neta as (
    select l.ticket_id, sum(l.monto) filter (where l.familia is null or l.familia not in (6, 17, 20)) as neta
      from public.pos_ndf_ticket_lines l join tk on tk.id = l.ticket_id
     group by l.ticket_id),
  -- 315: los registros del Club con sus facturas (socio, tarjeta, cupón y canje): una fila por registro y factura, y una sin
  -- factura si no cruzó. La regla del cruce vive en _club_registros_facturas; la usa también club_invitaciones_grupales_mes.
  reg as materialized (select * from public._club_registros_facturas(p_location, v_ini, v_fin)),
  -- Cada factura del Club, una vez, con todos sus motivos. «pax_reg» = 0 si el PoS no trae personas en NINGUNA factura de sus
  -- registros: ahí, y solo ahí, valen las que anotó la caja (en la primera factura, para no contarlas dos veces).
  fl as (
    select x.ticket_id as tid,
           bool_or(x.motivo = 'socio') as socio, bool_or(x.motivo = 'cupon') as cupon, bool_or(x.motivo = 'canje') as canje,
           bool_or(x.motivo = 'tarjeta') as tarjeta,
           bool_or(x.motivo in ('tarjeta', 'cupon') and not x.equipo) as anfitrion,
           bool_or(x.motivo in ('tarjeta', 'cupon') and x.equipo) as equipo,
           max(x.pax_reg) as pax_reg, bool_or(x.orden = 1) as primera,
           coalesce(sum(x.personas) filter (where x.orden = 1), 0) as anotadas
      from reg x where x.ticket_id is not null group by x.ticket_id),
  -- Lo que no se pudo medir, por mesa: registros del mes sin ninguna factura cerrada (anulada, no apareció o la caja todavía
  -- no cerró). Personas: las anotadas; sin anotar (socio o canje), una.
  sm as (
    select count(*) as mesas, coalesce(sum(z.p), 0) as personas
      from (select greatest(coalesce(sum(x.personas), 0), 1) as p
              from reg x
             where x.ticket_id is null and x.en >= v_ini and x.en < v_fin
               and not exists (select 1 from reg y where y.visita = x.visita and y.ticket_id is not null)
             group by coalesce(x.visita, x.registro_id::text)) z),
  -- Una fila por factura del mes: una factura cuenta una vez
  fa as (
    select tk.id, tk.pax, tk.regalia, tk.f, coalesce(n.neta, 0) as neta,
           -- venta COBRADA (decisión del dueño 14-nov): la neta menos lo regalado. Un canje o una cortesía que el PoS
           -- registra como regalía no suma a la vez como costo (abajo) y como venta.
           greatest(coalesce(n.neta, 0) - tk.regalia, 0) as cobrada,
           (fl.tid is not null) as club, coalesce(fl.socio, false) as socio,
           coalesce(fl.cupon, false) as cupon, coalesce(fl.canje, false) as canje, coalesce(fl.tarjeta, false) as tarjeta,
           -- 315: de quién es la mesa, UNA sola vez: la trajo un anfitrión, si no el equipo, si no es de un socio, si no de un canje
           case when fl.anfitrion then 'anfitriones' when fl.equipo then 'equipo' when fl.socio then 'socios'
                when fl.canje then 'canjes' end as origen,
           -- 315: la gente de la mesa según el PoS; si no la trae, la que anotó la caja (al menos una)
           case when tk.pax > 0 then tk.pax when fl.primera and fl.pax_reg = 0 then greatest(fl.anotadas, 1) else 0 end as personas
      from tk left join neta n on n.ticket_id = tk.id left join fl on fl.tid = tk.id),
  -- ── Descuento estimado: las MISMAS reglas que DESCUENTO_SIN_RESPALDO de club_excepciones (150/155: dmk, dpr, dday,
  -- ddia, dref), aplicadas a las líneas de las facturas del Club. Si se cambia una, se cambia la otra (la batería 160
  -- compara las dos sobre los mismos datos: caso 9b).
  -- Facturas con un marcador de descuento activo (856, 857, PROMO, tarjetas de hotel…); «total» = alguno sin % esperado
  li as materialized (   -- 315: una sola lectura de las líneas del período (antes, dos)
    select t.id as tid, t.fecha_registra as f, l.codigo_producto as cod, l.cantidad, l.monto,
           coalesce(l.es_cortesia, false) as es_cortesia, coalesce(l.es_pax, false) as es_pax
      from public.pos_ndf_tickets t join public.pos_ndf_ticket_lines l on l.ticket_id = t.id
     where t.local = p_location and t.estado = 'C'
       and t.fecha_registra >= v_ini - interval '31 days' and t.fecha_registra < v_fin),
  mk as materialized (
    select li.tid, bool_or(k.pct_esperado is null) as total
      from li join public.club_marcadores_descuento k
        on k.location_id = p_location and k.activo and k.codigo_producto = li.cod
     group by li.tid),
  -- Precios unitarios cobrados de los 30 días anteriores y del mes, por artículo, día y precio, con sus marcas
  pr as materialized (
    select li.cod, (li.f at time zone 'America/Costa_Rica')::date as dia, round(li.monto / li.cantidad, 2) as u,
           (k.tid is not null) as con_mk, coalesce(k.total, false) as mk_total, (fl.tid is not null) as club, count(*) as n
      from li left join mk k on k.tid = li.tid left join fl on fl.tid = li.tid
     where li.cantidad > 0 and li.monto > 0 and not li.es_cortesia and not li.es_pax and li.cod is not null
     group by 1, 2, 3, 4, 5, 6),
  -- dday: base de la referencia (sin marcador; además, fuera del Club)
  dday as (select cod, dia, u, sum(n) as n from pr where not con_mk and not club group by 1, 2, 3),
  -- ddia: regla del cambio de lista: todas las ventas del día salvo las respaldadas del todo (marcador sin %) y, acá,
  -- las del Club (si no, un socio que pidió el artículo solo ese día haría «lista nueva» de su propio descuento)
  ddia as (select cod, dia, u, sum(n) as n from pr where not mk_total and not club group by 1, 2, 3),
  umax as (select cod, max(u) as umax from pr where not con_mk and not club group by cod),
  -- Líneas de las facturas del Club, marcadas
  lc as (
    select l.codigo_producto as cod, l.cantidad, l.monto, l.precio, (fa.f at time zone 'America/Costa_Rica')::date as dia,
           fa.id as tid,
           coalesce(l.es_cortesia, false) as es_cortesia, coalesce(l.es_pax, false) as es_pax,
           (coalesce(v_cfg.cortesia_familia is not null and l.familia = v_cfg.cortesia_familia, false)
             or exists (select 1 from public.club_cortesias c where c.location_id = p_location and c.codigo_producto = l.codigo_producto)) as es_seccion,
           -- coalesce: sin PROMO cargada (promo_articulo_codigo null) el «in» daría null y la línea se perdería
           coalesce(l.codigo_producto in (v_cfg.lc_articulo_codigo, v_cfg.lc_invitado_codigo, v_cfg.promo_articulo_codigo), false)
             or exists (select 1 from public.club_marcadores_descuento k
                         where k.location_id = p_location and k.activo and k.codigo_producto = l.codigo_producto) as es_marca
      from public.pos_ndf_ticket_lines l join fa on fa.id = l.ticket_id
     where fa.club),
  -- Referencia: la moda de los 30 días anteriores al día de la línea (empate → el precio más alto)
  ref as (
    select distinct on (z.cod, z.dia) z.cod, z.dia, z.u as ref
      from (select d.cod, d.dia, p.u, sum(p.n) as n
              from (select distinct cod, dia from lc where cod is not null) d
              join dday p on p.cod = d.cod and p.dia >= d.dia - 30 and p.dia < d.dia
             group by d.cod, d.dia, p.u) z
     order by z.cod, z.dia, z.n desc, z.u desc),
  -- Cada línea candidata con su referencia y la parte de las ventas del día a ese precio o menos (cambio de lista)
  lp as (
    select x.tid, x.cod, x.dia, x.cantidad, round(x.monto / x.cantidad, 2) as u
      from lc x
     where x.cantidad > 0 and x.monto > 0 and x.cod is not null
       and not x.es_cortesia and not x.es_pax and not x.es_seccion and not x.es_marca),
  pd as (   -- 315: una vez por artículo, día y precio (antes se recalculaba tres veces por línea)
    select d.cod, d.dia, d.u, sum(q.n) filter (where q.u <= d.u * 1.001)::numeric / nullif(sum(q.n), 0) as parte_dia
      from (select distinct cod, dia, u from lp) d join ddia q on q.cod = d.cod and q.dia = d.dia
     group by d.cod, d.dia, d.u),
  dl as (
    select x.tid, x.cantidad, x.u, r.ref, m.umax, pd.parte_dia
      from lp x left join ref r on r.cod = x.cod and r.dia = x.dia left join umax m on m.cod = x.cod
      left join pd on pd.cod = x.cod and pd.dia = x.dia and pd.u = x.u),
  dsc as (
    select dl.*, (dl.ref is not null and dl.u < dl.ref * 0.99 and dl.u < dl.umax * 0.99
                  -- cambio de lista: si ese día ≥ 60 % de las ventas (fuera del Club) van a ese precio o menos, es precio nuevo
                  and coalesce(dl.parte_dia, 0) < 0.6) as es_desc
      from dl),
  ds as (
    select coalesce(sum((ref - u) * cantidad) filter (where es_desc), 0) as crc,
           count(*) filter (where es_desc) as lineas,
           count(distinct tid) filter (where es_desc) as facturas,
           count(*) filter (where ref is null) as sin_referencia
      from dsc),
  ct as (
    select count(*) as lineas, coalesce(sum(x.cantidad), 0) as unidades,
           coalesce(sum(coalesce(r.ref, nullif(x.precio, 0)) * x.cantidad), 0) as lista_crc,
           count(*) filter (where r.ref is null and coalesce(x.precio, 0) <= 0) as sin_precio
      from lc x left join ref r on r.cod = x.cod and r.dia = x.dia
     where x.es_seccion and coalesce(x.monto, 0) = 0 and x.cantidad > 0),
  -- 315: el costo del mes son los canjes de la app. Los de la página vieja, que entraron con la carga inicial y no tienen
  -- factura, van aparte (siguen en el pasivo, que es el libro entero).
  cj as (
    select count(*) filter (where m.origen = 'app') as canjes,
           coalesce(sum(m.creditos) filter (where m.origen = 'app'), 0) as creditos,
           coalesce(sum(m.creditos * m.valor_credito_crc) filter (where m.origen = 'app'), 0) as crc,
           count(*) filter (where m.origen <> 'app') as viejos,
           coalesce(sum(m.creditos * m.valor_credito_crc) filter (where m.origen <> 'app'), 0) as viejos_crc
      from public.club_movimientos m
     where m.location_id = p_location and m.tipo = 'canje' and m.fecha_visita >= v_ini and m.fecha_visita < v_fin),
  -- ── Pasivo: el libro del local, con cada movimiento en «pasivo» o «congelado» ─────────────────────────────────────
  cortes as (
    select a.objeto_id as miembro_id, max(a.en) as corte
      from public.club_auditoria a where a.accion = 'equipo_corte' and a.objeto_id is not null group by a.objeto_id),
  lb as (
    select m.tipo as mtipo, v.tipo, v.origen, v.personas, v.fecha_visita,
           v.personas::numeric / v.personas_por_credito as cr,
           v.personas::numeric / v.personas_por_credito * v.valor_credito_crc as crc,
           (m.tipo = 'equipo' or (k.corte is not null and v.registrado_en <= k.corte)) as congelado,
           v.miembro_id
      from public.club_movimientos v
      join public.club_miembros m on m.id = v.miembro_id
      left join cortes k on k.miembro_id = v.miembro_id
     where v.location_id = p_location and v.fecha_visita < v_fin),
  pz as (
    select
      coalesce(sum(personas) filter (where fecha_visita < v_ini), 0) as ini_p,
      coalesce(sum(cr)       filter (where fecha_visita < v_ini), 0) as ini_cr,
      coalesce(sum(crc)      filter (where fecha_visita < v_ini), 0) as ini_crc,
      coalesce(sum(personas) filter (where fecha_visita >= v_ini and tipo = 'tarjeta' and origen = 'app'), 0) as em_p,
      coalesce(sum(cr)       filter (where fecha_visita >= v_ini and tipo = 'tarjeta' and origen = 'app'), 0) as em_cr,
      coalesce(sum(crc)      filter (where fecha_visita >= v_ini and tipo = 'tarjeta' and origen = 'app'), 0) as em_crc,
      coalesce(sum(personas) filter (where fecha_visita >= v_ini and tipo = 'tarjeta' and origen <> 'app'), 0) as ci_p,
      coalesce(sum(cr)       filter (where fecha_visita >= v_ini and tipo = 'tarjeta' and origen <> 'app'), 0) as ci_cr,
      coalesce(sum(crc)      filter (where fecha_visita >= v_ini and tipo = 'tarjeta' and origen <> 'app'), 0) as ci_crc,
      coalesce(sum(personas) filter (where fecha_visita >= v_ini and tipo = 'canje'), 0) as cj_p,
      coalesce(sum(cr)       filter (where fecha_visita >= v_ini and tipo = 'canje'), 0) as cj_cr,
      coalesce(sum(crc)      filter (where fecha_visita >= v_ini and tipo = 'canje'), 0) as cj_crc,
      coalesce(sum(personas) filter (where fecha_visita >= v_ini and tipo = 'vencimiento'), 0) as ve_p,
      coalesce(sum(cr)       filter (where fecha_visita >= v_ini and tipo = 'vencimiento'), 0) as ve_cr,
      coalesce(sum(crc)      filter (where fecha_visita >= v_ini and tipo = 'vencimiento'), 0) as ve_crc,
      coalesce(sum(personas) filter (where fecha_visita >= v_ini and tipo in ('ajuste','restitucion')), 0) as aj_p,
      coalesce(sum(cr)       filter (where fecha_visita >= v_ini and tipo in ('ajuste','restitucion')), 0) as aj_cr,
      coalesce(sum(crc)      filter (where fecha_visita >= v_ini and tipo in ('ajuste','restitucion')), 0) as aj_crc,
      coalesce(sum(personas), 0) as fin_p, coalesce(sum(cr), 0) as fin_cr, coalesce(sum(crc), 0) as fin_crc
      from lb where not congelado),
  -- Lo canjeable al cierre, cuenta por cuenta (club_creditos redondea a medio crédito): la diferencia con el saldo final
  -- son las personas que todavía no completan medio crédito.
  pc as (
    select coalesce(sum(public.club_creditos(greatest(s.p, 0), v_cfg.personas_por_credito)), 0) as canjeable_cr,
           count(*) filter (where s.p > 0) as cuentas
      from (select miembro_id, sum(personas) as p from lb where not congelado group by miembro_id) s),
  cg as (
    select coalesce(sum(personas), 0) as p, coalesce(sum(cr), 0) as cr, coalesce(sum(crc), 0) as crc,
           count(distinct miembro_id) filter (where true) as cuentas
      from lb where congelado),
  -- Totales del mes
  t as (
    select count(*) as facturas, coalesce(sum(cobrada), 0) as venta, coalesce(sum(neta), 0) as venta_neta,
           coalesce(sum(neta) filter (where club), 0) as club_neta,
           count(*) filter (where club) as club_f, coalesce(sum(cobrada) filter (where club), 0) as club_v,
           coalesce(sum(pax) filter (where club), 0) as club_pax,
           count(*) filter (where socio) as socio_f, coalesce(sum(cobrada) filter (where socio), 0) as socio_v,
           coalesce(sum(pax) filter (where socio), 0) as socio_pax,
           count(*) filter (where not socio) as nosocio_f, coalesce(sum(cobrada) filter (where not socio), 0) as nosocio_v,
           coalesce(sum(pax) filter (where not socio), 0) as nosocio_pax,
           count(*) filter (where cupon) as cupon_f, coalesce(sum(cobrada) filter (where cupon), 0) as cupon_v,
           coalesce(sum(pax) filter (where cupon), 0) as cupon_pax,
           count(*) filter (where canje) as canje_f, coalesce(sum(cobrada) filter (where canje), 0) as canje_v,
           count(*) filter (where tarjeta) as tarjeta_f, coalesce(sum(cobrada) filter (where tarjeta), 0) as tarjeta_v,
           -- 315: la gente y la plata de las MISMAS facturas, por de quién es la mesa
           coalesce(sum(personas) filter (where club), 0) as club_p, count(*) filter (where club and pax = 0 and personas > 0) as anotada_f,
           count(*) filter (where origen = 'anfitriones') as o1_f, coalesce(sum(personas) filter (where origen = 'anfitriones'), 0) as o1_p,
           coalesce(sum(cobrada) filter (where origen = 'anfitriones'), 0) as o1_v,
           count(*) filter (where origen = 'equipo') as o2_f, coalesce(sum(personas) filter (where origen = 'equipo'), 0) as o2_p,
           coalesce(sum(cobrada) filter (where origen in ('anfitriones', 'equipo')), 0) as o2_ac,
           count(*) filter (where origen = 'socios') as o3_f, coalesce(sum(personas) filter (where origen = 'socios'), 0) as o3_p,
           coalesce(sum(cobrada) filter (where origen in ('anfitriones', 'equipo', 'socios')), 0) as o3_ac,
           count(*) filter (where origen = 'canjes') as o4_f, coalesce(sum(personas) filter (where origen = 'canjes'), 0) as o4_p,
           count(*) filter (where club and regalia > 0) as reg_f,
           coalesce(sum(regalia) filter (where club), 0) as reg_crc,
           coalesce(sum(regalia) filter (where canje), 0) as reg_canje_crc
      from fa)
  select jsonb_build_object(
    'mes', to_char(v_mes, 'YYYY-MM'), 'local', p_location,
    'local_nombre', coalesce(v_cfg.nombre, v_cfg.location_id),
    'parcial', v_mes >= v_corte,
    'generado_en', now(),
    'pos_sin_datos', t.facturas = 0,
    'config', jsonb_build_object('cortesia_costo_pct', v_cfg.cortesia_costo_pct, 'valor_credito_crc', v_cfg.valor_credito_crc,
                                 'personas_por_credito', v_cfg.personas_por_credito),
    -- 315: «el Club trajo N personas y dejó ₡X». Cada factura del Club cuenta una vez, con su gente y su venta cobrada; los
    -- orígenes suman el total exacto (el redondeo se acumula, no se pierde). «sin_medir» va aparte: no está en N ni en X.
    'mesas', jsonb_build_object(
      'facturas', t.club_f, 'personas', t.club_p, 'venta_crc', round(t.club_v), 'facturas_sin_pax', t.anotada_f,
      'por_origen', jsonb_build_object(
        'anfitriones', jsonb_build_object('facturas', t.o1_f, 'personas', t.o1_p, 'venta_crc', round(t.o1_v)),
        'equipo', jsonb_build_object('facturas', t.o2_f, 'personas', t.o2_p, 'venta_crc', round(t.o2_ac) - round(t.o1_v)),
        'socios', jsonb_build_object('facturas', t.o3_f, 'personas', t.o3_p, 'venta_crc', round(t.o3_ac) - round(t.o2_ac)),
        'canjes', jsonb_build_object('facturas', t.o4_f, 'personas', t.o4_p, 'venta_crc', round(t.club_v) - round(t.o3_ac))),
      'sin_medir', jsonb_build_object('mesas', sm.mesas, 'personas', sm.personas)),
    'plata', jsonb_build_object(
      'venta_respaldada_crc', round(t.club_v),            -- cobrada: neta − regalía (base de la tasa)
      'venta_respaldada_neta_crc', round(t.club_neta),    -- neta de Ventas, de referencia (incluye lo regalado)
      'facturas_club', t.club_f,
      'facturas_mes', t.facturas,
      'venta_mes_crc', round(t.venta),
      'venta_mes_neta_crc', round(t.venta_neta),
      'descuento_estimado_crc', round(ds.crc),
      'descuento_lineas', ds.lineas, 'descuento_facturas', ds.facturas, 'lineas_sin_referencia', ds.sin_referencia,
      'cortesias_lineas', ct.lineas, 'cortesias_unidades', ct.unidades,
      'cortesias_lista_crc', round(ct.lista_crc),
      'cortesias_costo_crc', round(ct.lista_crc * v_cfg.cortesia_costo_pct / 100),
      'cortesias_sin_precio', ct.sin_precio,
      'canjes', cj.canjes, 'creditos_canjeados', cj.creditos, 'canjes_crc', round(cj.crc),
      'canjes_viejos', cj.viejos, 'canjes_viejos_crc', round(cj.viejos_crc),   -- 315: fuera del costo
      'costo_total_crc', round(ds.crc) + round(ct.lista_crc * v_cfg.cortesia_costo_pct / 100) + round(cj.crc),
      'tasa_efectiva_pct', case when t.club_v > 0
        then round(100 * (round(ds.crc) + round(ct.lista_crc * v_cfg.cortesia_costo_pct / 100) + round(cj.crc)) / t.club_v, 1) end,
      'por_motivo', jsonb_build_object(
        'socio', jsonb_build_object('facturas', t.socio_f, 'venta_crc', round(t.socio_v)),
        'tarjeta', jsonb_build_object('facturas', t.tarjeta_f, 'venta_crc', round(t.tarjeta_v)),
        'cupon', jsonb_build_object('facturas', t.cupon_f, 'venta_crc', round(t.cupon_v)),
        'canje', jsonb_build_object('facturas', t.canje_f, 'venta_crc', round(t.canje_v)))),
    'regalia', jsonb_build_object('facturas', t.reg_f, 'crc', round(t.reg_crc), 'en_canjes_crc', round(t.reg_canje_crc)),
    'comparacion', jsonb_build_object(
      'con_socio', jsonb_build_object('facturas', t.socio_f, 'venta_crc', round(t.socio_v), 'personas', t.socio_pax,
                                      'tiquete_crc', case when t.socio_f > 0 then round(t.socio_v / t.socio_f) end,
                                      'personas_por_factura', case when t.socio_f > 0 then round(t.socio_pax::numeric / t.socio_f, 1) end,
                                      'por_persona_crc', case when t.socio_pax > 0 then round(t.socio_v / t.socio_pax) end),
      'sin_socio', jsonb_build_object('facturas', t.nosocio_f, 'venta_crc', round(t.nosocio_v), 'personas', t.nosocio_pax,
                                      'tiquete_crc', case when t.nosocio_f > 0 then round(t.nosocio_v / t.nosocio_f) end,
                                      'personas_por_factura', case when t.nosocio_f > 0 then round(t.nosocio_pax::numeric / t.nosocio_f, 1) end,
                                      'por_persona_crc', case when t.nosocio_pax > 0 then round(t.nosocio_v / t.nosocio_pax) end),
      'con_cupon', jsonb_build_object('facturas', t.cupon_f, 'venta_crc', round(t.cupon_v), 'personas', t.cupon_pax,
                                      'tiquete_crc', case when t.cupon_f > 0 then round(t.cupon_v / t.cupon_f) end,
                                      'personas_por_factura', case when t.cupon_f > 0 then round(t.cupon_pax::numeric / t.cupon_f, 1) end,
                                      'por_persona_crc', case when t.cupon_pax > 0 then round(t.cupon_v / t.cupon_pax) end)),
    'pasivo', jsonb_build_object(
      'saldo_inicial', jsonb_build_object('personas', pz.ini_p, 'creditos', round(pz.ini_cr, 1), 'crc', round(pz.ini_crc)),
      'emitidos',      jsonb_build_object('personas', pz.em_p,  'creditos', round(pz.em_cr, 1),  'crc', round(pz.em_crc)),
      'carga_inicial', jsonb_build_object('personas', pz.ci_p,  'creditos', round(pz.ci_cr, 1),  'crc', round(pz.ci_crc)),
      'canjeados',     jsonb_build_object('personas', pz.cj_p,  'creditos', round(pz.cj_cr, 1),  'crc', round(pz.cj_crc)),
      'vencidos',      jsonb_build_object('personas', pz.ve_p,  'creditos', round(pz.ve_cr, 1),  'crc', round(pz.ve_crc)),
      'ajustes',       jsonb_build_object('personas', pz.aj_p,  'creditos', round(pz.aj_cr, 1),  'crc', round(pz.aj_crc)),
      'saldo_final',   jsonb_build_object('personas', pz.fin_p, 'creditos', round(pz.fin_cr, 1), 'crc', round(pz.fin_crc)),
      'canjeable_creditos', pc.canjeable_cr, 'cuentas_con_saldo', pc.cuentas,
      'congelado', jsonb_build_object('personas', cg.p, 'creditos', round(cg.cr, 1), 'crc', round(cg.crc), 'cuentas', cg.cuentas))
  ) into r
  from t, ds, ct, cj, pz, pc, cg, sm;
  return r;
end;
$function$;

comment on function public.club_tablero_mes(date, text) is
  'Club → Resultados y Tablero (160, 315): gente y plata de las mesas del Club (socio, tarjeta, cupón o canje; cada factura una vez), lo que costó y el pasivo de créditos, por mes (hora CR) y local. owner, manager de sus locales y contador activos; solo totales, sin datos personales; deja rastro en club_auditoria.';

-- ── 3. La invitación grupal: qué facturas ya están en la venta respaldada, con la misma regla ───────────────────────
do $inv315$
declare
  v_def text := pg_get_functiondef('public.club_invitaciones_grupales_mes(date,text)'::regprocedure);
  v_ini int := position('  reg as (' in v_def);
  v_fin int := position('  tablero as (' in v_def);
begin
  if v_ini = 0 or v_fin <= v_ini then
    raise exception '315: club_invitaciones_grupales_mes no tiene la parte esperada: se para sin tocar nada';
  end if;
  execute overlay(v_def placing
    '  -- 315: la misma función interna que usa club_tablero_mes (socio, tarjeta, cupón y canje).' || chr(10) ||
    '  reg as (' || chr(10) ||
    '    select distinct x.ticket_id as tid from public._club_registros_facturas(p_location, v_ini, v_fin) x' || chr(10) ||
    '     where x.ticket_id is not null),' || chr(10)
    from v_ini for v_fin - v_ini);
end $inv315$;

-- ── Verificación: si algo no quedó como se espera, aborta ───────────────────────────────────────────────────────────
do $ver315$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.club_tablero_mes(date,text)',               'df868365159ddcc0d5171c24a6519014'),
      ('public.club_invitaciones_grupales_mes(date,text)', '87ea596d9dc9202284df5808edcce4fb')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(p.prosrc) is distinct from f.huella
      or not p.prosecdef or p.proconfig is distinct from array['search_path=public, pg_temp']
      or has_function_privilege('anon', p.oid, 'execute') or not has_function_privilege('authenticated', p.oid, 'execute');
  if v is not null then
    raise exception '315: no quedaron como se espera: %', v;
  end if;
  if has_function_privilege('authenticated', 'public._club_registros_facturas(text,timestamptz,timestamptz)', 'execute')
     or has_function_privilege('anon', 'public._club_registros_facturas(text,timestamptz,timestamptz)', 'execute') then
    raise exception '315: _club_registros_facturas quedó abierta a la app';
  end if;
end $ver315$;

commit;
