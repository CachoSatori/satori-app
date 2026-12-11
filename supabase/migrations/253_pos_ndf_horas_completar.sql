-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 253 · Horas por plato del histórico: modo «solo horas» (pos_ndf_horas_completar)        ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- Decisión del dueño, 11-dic: las horas por plato del histórico se cargan SIN tocar nada más. Reemplaza al B2 del #523
-- (el verificador encontró que el reenvío completo por `pos_ndf_ingestar` pisa la factura entera, montos incluidos).
--
-- Agrega UNA función, `pos_ndf_horas_completar(p_local, p_lote, p_seco)`, que:
--   · SOLO hace UPDATE de las cinco columnas `pedido_*_en` de `pos_ndf_ticket_lines` (mig 250);
--   · SOLO en líneas que ya existen, por la clave estable (local, numero_factura, codigo_producto) — ver «La clave»;
--   · SOLO si la columna está en null: `coalesce(hora_guardada, hora_nueva)`; nunca pisa una hora que ya está;
--   · nunca inserta ni borra, y ninguna otra columna cambia (lo prueba la batería con una huella md5 de todas las demás
--     columnas de las líneas y de los tickets, antes y después);
--   · con `p_seco = true` no escribe nada y devuelve lo que haría (el valor por defecto es SECO: escribir hay que pedirlo);
--   · devuelve conteos por día: claves, no encontradas (sin ticket / sin línea), líneas encontradas, a completar,
--     actualizadas, ya completas, con conflicto (hora guardada distinta de la nueva: NO se pisa, se cuenta) y claves cuyo
--     ticket es de otro día.
--
-- La clave (por qué no hay «número de línea»): las líneas se REEMPLAZAN enteras en cada ingesta (borrar + insertar, mig
-- 082/250), su `id` es un uuid nuevo cada vez y la tabla no guarda el renglón de `FAC_FacturasDet`. Lo estable es el
-- ticket (`unique (local, numero_factura)`) y, dentro de él, el producto. Y es exactamente la granularidad de las horas:
-- el agente (`pos-bridge/tiempos.ts`, `pegarTiempos`) cruza por (factura, producto) y TODAS las líneas de ese producto en
-- esa factura reciben las mismas cinco horas (todas iguales o null). Así que completar «todas las líneas del producto en la
-- factura» deja lo mismo que habría dejado el agente, sin tocar nada más.
--
-- Quién la ejecuta: solo `service_role` (la Edge `ingest-ndf-horas`, con el mismo `x-ingest-secret` de la ingesta; el
-- local sale del secreto, nunca del lote). `anon` y `authenticated` no. SECURITY INVOKER a propósito: no hace falta
-- elevar nada (service_role ya puede escribir la tabla), así que un EXECUTE mal dado no abre la tabla a nadie.
--
-- Concurrencia: toma el MISMO candado por local que `pos_ndf_ingestar` (`pos_ndf_ingest:<local>`): un lote de horas y un
-- lote del agente en vivo nunca se cruzan (la ingesta borra e inserta líneas; esto las actualiza).
--
-- GUARDA: exige la 250 (las cinco columnas y `_pos_ndf_instante`) y que la función no exista. Si no, se para sin tocar nada.
-- NO toca: tickets, cash_movements (I5), posFiscal, pg_net, el disparador del catálogo (es AFTER INSERT: un UPDATE no lo
-- dispara), RLS ni permisos de las tablas.
-- Vuelta atrás: scripts/sql/253_rollback.sql. Pruebas: scripts/sql/253_pruebas.sql (con 253_pruebas.py; terminan en ROLLBACK).
begin;

do $guarda253$
begin
  if (select count(*) from information_schema.columns
       where table_schema = 'public' and table_name = 'pos_ndf_ticket_lines'
         and column_name in ('pedido_registra_en', 'pedido_envia_en', 'pedido_preparando_en', 'pedido_prepara_en',
                             'pedido_sirve_en')
         and data_type = 'timestamp with time zone') <> 5
     or to_regprocedure('public._pos_ndf_instante(text)') is null then
    raise exception '253: falta la 250 (columnas pedido_*_en o _pos_ndf_instante): se para sin tocar nada';
  end if;
  if to_regprocedure('public.pos_ndf_horas_completar(text,jsonb,boolean)') is not null then
    raise exception '253: ya aplicada (pos_ndf_horas_completar existe): se para sin tocar nada';
  end if;
end
$guarda253$;

create function public.pos_ndf_horas_completar(p_local text, p_lote jsonb, p_seco boolean default true)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  v_n     int;
  v_mal   bigint;
  v_res   jsonb;
begin
  if p_local is null or p_local !~ '^[a-z0-9-]{2,40}$' then
    raise exception 'local no válido' using errcode = 'P0001';
  end if;
  if p_seco is null then
    raise exception 'seco no puede ser null' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_lote) is distinct from 'array' then
    raise exception 'lote no válido: tiene que ser un arreglo' using errcode = 'P0001';
  end if;
  v_n := jsonb_array_length(p_lote);
  if v_n > 5000 then
    raise exception 'lote de % claves: el tope es 5000', v_n using errcode = 'P0001';
  end if;

  -- Cada clave: un objeto con SOLO estas claves; factura, producto y día válidos. Cualquier otra cosa tumba el lote entero
  -- (fail-closed: el que manda es un script nuestro, un lote raro es un error de código, no un dato a esquivar).
  select a.ord into v_mal
    from jsonb_array_elements(p_lote) with ordinality a(x, ord)
   where jsonb_typeof(x) is distinct from 'object'
      or exists (select 1 from jsonb_object_keys(x) k
                  where k not in ('numero_factura', 'codigo_producto', 'dia', 'pedido_registra_en', 'pedido_envia_en',
                                  'pedido_preparando_en', 'pedido_prepara_en', 'pedido_sirve_en'))
      or coalesce(x ->> 'numero_factura', '') !~ '^[^\s].{0,59}$'
      or coalesce(x ->> 'codigo_producto', '') !~ '^[^\s].{0,199}$'
      or coalesce(x ->> 'dia', '') !~ '^\d{4}-\d{2}-\d{2}$'
      or not pg_catalog.pg_input_is_valid(x ->> 'dia', 'date')
   order by a.ord
   limit 1;
  if v_mal is not null then
    raise exception 'lote no válido: la clave % no tiene la forma esperada', v_mal using errcode = 'P0001';
  end if;
  select count(*) into v_mal from (
    select 1 from jsonb_array_elements(p_lote) x
     group by x ->> 'numero_factura', x ->> 'codigo_producto' having count(*) > 1) d;
  if v_mal > 0 then
    raise exception 'lote no válido: % clave(s) (factura, producto) repetida(s)', v_mal using errcode = 'P0001';
  end if;

  -- El mismo candado que pos_ndf_ingestar: nunca en paralelo con un lote del agente del mismo local.
  perform pg_advisory_xact_lock(hashtextextended('pos_ndf_ingest:' || p_local, 0));

  with e0 as materialized (
    -- cada hora se convierte UNA vez (`_pos_ndf_instante` lleva search_path propio: no se inlinea y cada llamada cuesta)
    select x, x ->> 'numero_factura' as nf, x ->> 'codigo_producto' as cod, (x ->> 'dia')::date as dia,
           public._pos_ndf_instante(x ->> 'pedido_registra_en')   as h1,
           public._pos_ndf_instante(x ->> 'pedido_envia_en')      as h2,
           public._pos_ndf_instante(x ->> 'pedido_preparando_en') as h3,
           public._pos_ndf_instante(x ->> 'pedido_prepara_en')    as h4,
           public._pos_ndf_instante(x ->> 'pedido_sirve_en')      as h5
      from jsonb_array_elements(p_lote) x
  ), e as (
    -- texto presente que no es un instante ISO en UTC: queda null (nunca un error), y se cuenta
    select nf, cod, dia, h1, h2, h3, h4, h5,
           ((x ->> 'pedido_registra_en'   is not null and h1 is null)::int + (x ->> 'pedido_envia_en'   is not null and h2 is null)::int
          + (x ->> 'pedido_preparando_en' is not null and h3 is null)::int + (x ->> 'pedido_prepara_en' is not null and h4 is null)::int
          + (x ->> 'pedido_sirve_en'      is not null and h5 is null)::int) as ilegibles
      from e0
  ), et as (
    select e.*, t.id as ticket_id, (t.fecha_registra at time zone 'America/Costa_Rica')::date as dia_ticket
      from e
      left join public.pos_ndf_tickets t on t.local = p_local and t.numero_factura = e.nf
  ), m as (
    -- una fila por línea que existe para la clave (o una sola, con lid null, si no hay ninguna): con lo que tiene hoy y
    -- lo que llega. Una sola pasada por los índices; nada de volver a cruzar CTE (sin estadísticas, el planificador hace
    -- un bucle anidado: medido 2,8 s para un mes; así, décimas).
    select et.dia, et.nf, et.cod, et.ticket_id, et.dia_ticket, et.ilegibles,
           (et.h1 is null and et.h2 is null and et.h3 is null and et.h4 is null and et.h5 is null) as sin_hora,
           l.id as lid,
           (l.id is not null and l.pedido_registra_en   is null and et.h1 is not null) as f1,
           (l.id is not null and l.pedido_envia_en      is null and et.h2 is not null) as f2,
           (l.id is not null and l.pedido_preparando_en is null and et.h3 is not null) as f3,
           (l.id is not null and l.pedido_prepara_en    is null and et.h4 is not null) as f4,
           (l.id is not null and l.pedido_sirve_en      is null and et.h5 is not null) as f5,
           (l.pedido_registra_en   <> et.h1 or l.pedido_envia_en   <> et.h2 or l.pedido_preparando_en <> et.h3
             or l.pedido_prepara_en <> et.h4 or l.pedido_sirve_en  <> et.h5) is true as conflicto
      from et
      left join public.pos_ndf_ticket_lines l on l.ticket_id = et.ticket_id and l.codigo_producto = et.cod
  ), u as (
    -- SOLO las cinco horas, SOLO donde están en null (coalesce: lo guardado manda). Nada más se nombra acá.
    update public.pos_ndf_ticket_lines l
       set pedido_registra_en   = coalesce(l.pedido_registra_en,   et.h1),
           pedido_envia_en      = coalesce(l.pedido_envia_en,      et.h2),
           pedido_preparando_en = coalesce(l.pedido_preparando_en, et.h3),
           pedido_prepara_en    = coalesce(l.pedido_prepara_en,    et.h4),
           pedido_sirve_en      = coalesce(l.pedido_sirve_en,      et.h5)
      from et
     where not p_seco
       and l.ticket_id = et.ticket_id and l.codigo_producto = et.cod
       and ((l.pedido_registra_en is null and et.h1 is not null) or (l.pedido_envia_en is null and et.h2 is not null)
         or (l.pedido_preparando_en is null and et.h3 is not null) or (l.pedido_prepara_en is null and et.h4 is not null)
         or (l.pedido_sirve_en is null and et.h5 is not null))
    returning et.dia
  ), ua as (
    select dia, count(*) as actualizadas from u group by dia
  ), por_clave as (
    select dia, nf, cod, ticket_id, dia_ticket, ilegibles, sin_hora,
           count(lid)                                                           as encontradas,
           count(lid) filter (where f1 or f2 or f3 or f4 or f5)                 as a_completar,
           count(lid) filter (where not (f1 or f2 or f3 or f4 or f5))           as ya_completas,
           count(lid) filter (where conflicto)                                  as conflictos,
           sum(f1::int + f2::int + f3::int + f4::int + f5::int)                 as columnas
      from m
     group by dia, nf, cod, ticket_id, dia_ticket, ilegibles, sin_hora
  ), pd as (
    select dia,
           count(*)                                                   as claves,
           count(*) filter (where sin_hora)                           as claves_sin_hora,
           count(*) filter (where ticket_id is null)                  as claves_sin_ticket,
           count(*) filter (where ticket_id is not null and encontradas = 0) as claves_sin_linea,
           count(*) filter (where ticket_id is not null and dia_ticket <> dia) as claves_otro_dia,
           coalesce(sum(ilegibles), 0)                                as horas_ilegibles,
           coalesce(sum(encontradas), 0)                              as lineas_encontradas,
           coalesce(sum(a_completar), 0)                              as lineas_a_completar,
           coalesce(sum(ya_completas), 0)                             as lineas_ya_completas,
           coalesce(sum(conflictos), 0)                               as lineas_con_conflicto,
           coalesce(sum(columnas), 0)                                 as columnas_a_llenar
      from por_clave
     group by dia
  ), por_dia as (
    select pd.*, coalesce(ua.actualizadas, 0) as lineas_actualizadas
      from pd left join ua using (dia)
  )
  select jsonb_build_object(
           'seco', p_seco,
           'local', p_local,
           'claves', v_n,
           'totales', jsonb_build_object(
              'claves',                coalesce(sum(claves), 0),
              'claves_sin_hora',       coalesce(sum(claves_sin_hora), 0),
              'claves_no_encontradas', coalesce(sum(claves_sin_ticket + claves_sin_linea), 0),
              'claves_sin_ticket',     coalesce(sum(claves_sin_ticket), 0),
              'claves_sin_linea',      coalesce(sum(claves_sin_linea), 0),
              'claves_otro_dia',       coalesce(sum(claves_otro_dia), 0),
              'horas_ilegibles',       coalesce(sum(horas_ilegibles), 0),
              'lineas_encontradas',    coalesce(sum(lineas_encontradas), 0),
              'lineas_a_completar',    coalesce(sum(lineas_a_completar), 0),
              'lineas_actualizadas',   coalesce(sum(lineas_actualizadas), 0),
              'lineas_ya_completas',   coalesce(sum(lineas_ya_completas), 0),
              'lineas_con_conflicto',  coalesce(sum(lineas_con_conflicto), 0),
              'columnas_a_llenar',     coalesce(sum(columnas_a_llenar), 0)),
           'por_dia', coalesce(jsonb_agg(jsonb_build_object(
              'dia', dia, 'claves', claves, 'claves_sin_hora', claves_sin_hora,
              'claves_no_encontradas', claves_sin_ticket + claves_sin_linea,
              'claves_sin_ticket', claves_sin_ticket, 'claves_sin_linea', claves_sin_linea,
              'claves_otro_dia', claves_otro_dia, 'horas_ilegibles', horas_ilegibles,
              'lineas_encontradas', lineas_encontradas, 'lineas_a_completar', lineas_a_completar,
              'lineas_actualizadas', lineas_actualizadas, 'lineas_ya_completas', lineas_ya_completas,
              'lineas_con_conflicto', lineas_con_conflicto, 'columnas_a_llenar', columnas_a_llenar)
              order by dia), '[]'::jsonb))
    into v_res
    from por_dia;

  return v_res;
end;
$$;

revoke all on function public.pos_ndf_horas_completar(text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.pos_ndf_horas_completar(text, jsonb, boolean) to service_role;
comment on function public.pos_ndf_horas_completar(text, jsonb, boolean) is
  'Mig 253. Modo «solo horas»: completa las cinco pedido_*_en de pos_ndf_ticket_lines por (local, numero_factura, codigo_producto), solo donde están en null. Nunca inserta, borra ni toca otra columna. p_seco (por defecto true) no escribe. Solo service_role (Edge ingest-ndf-horas).';

commit;
