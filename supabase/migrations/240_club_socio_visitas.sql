-- 240 (bloque operacion2) · Club: sección «Visitas» en la ficha del socio (Club → Miembros → ficha).
--
-- Decisión del dueño (8-dic, opción a): la ficha mostraba «Sin movimientos» a un socio que vino varias veces, porque el
-- Historial lista solo club_movimientos (créditos) y las visitas de socio viven en club_visitas_socio (150). Ranking y
-- Reportes sí las usan, pero solo agregadas. El dueño eligió una función nueva + la pantalla en un PR (8-dic 09:30).
--
-- ── POR QUÉ HACE FALTA UNA MIGRACIÓN ────────────────────────────────────────────────────────────
--   · club_visitas_socio no tiene grant ni política para authenticated (150: revoke all). No se abre la tabla.
--   · Ninguna función existente devuelve las visitas de UN socio con fecha, local y factura: club_ranking_socios,
--     club_cohortes_socios, club_tablero_mes y los reportes dan conteos o un resumen por socio.
--   · club_visitas (la tabla vieja que el staff sí lee) no la escribe ninguna migración: siempre vacía.
--
-- ── QUÉ HACE ───────────────────────────────────────────────────────────────────────────────────
--   club_socio_visitas(p_miembro, p_limite = 20, p_antes = null, p_antes_id = null) (NUEVA, SECURITY DEFINER, STABLE,
--   search_path fijo):
--   · Roles: owner y manager (los que abren la ficha en Club → Miembros). El resto (cajero, contador, salonero…) y
--     anon: 42501. El cajero ve la ficha de solo lectura de la 237, que no trae historial.
--   · Manager: ficha de otro local → club_exigir_local_de (172/176): 42501 «Ficha de otro local», el texto que la app
--     traduce a «Esta ficha es de otro local: la atiende el manager de ese local o el owner.». Y de las visitas, solo
--     las de sus locales (club_ve_ficha, 176, sobre el local de la visita): una visita en otro local no se le muestra.
--     Owner: todas.
--   · Ficha que no existe → P0002.
--   · Columnas: id, registrada_en (timestamptz; la app la muestra en hora CR), fecha (día CR), location_id, local
--     (nombre del Club en ese local, o el del local), facturas (números de factura del PoS cruzados con la visita, con
--     club_cruce_facturas, la misma lectura que el Ranking; si no hay cruce y la caja eligió una factura, ese número).
--     Sin montos, contactos, quién la registró, beneficio ni datos del pedido.
--   · Orden: la más nueva arriba (registrada_en desc, id desc). Página: p_limite entre 1 y 100 (null = 20); la
--     siguiente con el cursor compuesto de la última fila: p_antes = su registrada_en y p_antes_id = su id
--     ((registrada_en, id) < (p_antes, p_antes_id), el mismo orden: dos visitas con la misma hora no se saltan).
--     Solo p_antes (sin id): estricto <.
--   · Sin rastro en club_auditoria: la ficha no registra aperturas (el rastro del contacto lo deja
--     club_miembro_contacto_ver, aparte) y esta lista no trae datos de contacto.
--
-- ── LO QUE NO TOCA ─────────────────────────────────────────────────────────────────────────────
--   · Ninguna tabla, política, grant de tabla ni función existente (no reemplaza nada: R13 no aplica). Solo lectura:
--     no escribe cash_movements (I5) ni ninguna tabla.
--
-- Ronda 2 (verificador del #492): cursor compuesto (M1) y club_exigir_local_de (M2).
-- Vuelta atrás: scripts/sql/240_rollback.sql. Pruebas: scripts/sql/240_pruebas.sql (+ .py), en transacción descartada.
begin;

do $$
begin
  if to_regprocedure('public.club_ve_ficha(text)') is null or to_regprocedure('public.club_cruce_facturas(text,jsonb,text)') is null
     or to_regprocedure('public.club_exigir_local_de(text)') is null
     or to_regclass('public.club_visitas_socio') is null or to_regclass('public.pos_ndf_tickets') is null then
    raise exception '240: falta la 150, la 172 o la 176 (club_ve_ficha / club_cruce_facturas / club_exigir_local_de / club_visitas_socio / pos_ndf_tickets)';
  end if;
  if to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz,uuid)') is not null
     or to_regprocedure('public.club_socio_visitas(uuid,int,timestamptz)') is not null then
    raise exception '240: ya existe club_socio_visitas: se para sin tocar nada';
  end if;
end $$;

create function public.club_socio_visitas(p_miembro uuid, p_limite int default 20, p_antes timestamptz default null,
                                          p_antes_id uuid default null)
returns table (id uuid, registrada_en timestamptz, fecha date, location_id text, local text, facturas text[])
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rol public.user_role := public.get_my_role();
  v_loc text;
begin
  if v_rol is null or v_rol not in ('owner','manager') then
    raise exception 'Sin permiso' using errcode = '42501';
  end if;
  select m.location_id into v_loc from public.club_miembros m where m.id = p_miembro;
  if not found then
    raise exception 'No existe esa ficha' using errcode = 'P0002';
  end if;
  perform public.club_exigir_local_de(v_loc);   -- manager con ficha de otro local: 42501 «Ficha de otro local» (176)
  return query
    select v.id, v.registrada_en, v.fecha, v.location_id,
           coalesce(nullif(cc.nombre, ''), l.name, v.location_id)::text,
           coalesce(
             nullif((select array_agg(t.numero_factura::text order by k.ord)
                       from unnest(public.club_cruce_facturas(v.location_id, v.pos_ref, null)) with ordinality as k(tid, ord)
                       join public.pos_ndf_tickets t on t.id = k.tid), '{}'),
             case when v.pos_ref->>'numero_factura' is not null then array[v.pos_ref->>'numero_factura'] end,
             '{}'::text[])
      from public.club_visitas_socio v
      left join public.club_config cc on cc.location_id = v.location_id
      left join public.locations l on l.id = v.location_id
     where v.miembro_id = p_miembro
       and public.club_ve_ficha(v.location_id)
       and (p_antes is null
            or (p_antes_id is null and v.registrada_en < p_antes)
            or (p_antes_id is not null and (v.registrada_en, v.id) < (p_antes, p_antes_id)))
     order by v.registrada_en desc, v.id desc
     limit least(greatest(coalesce(p_limite, 20), 1), 100);
end;
$$;
revoke all on function public.club_socio_visitas(uuid, int, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.club_socio_visitas(uuid, int, timestamptz, uuid) to authenticated;
comment on function public.club_socio_visitas(uuid, int, timestamptz, uuid) is
  '240: visitas del socio para la ficha (Club → Miembros). Owner y manager (manager: ficha y visitas de sus locales, club_ve_ficha). Fecha, local y factura; sin montos ni contacto. La más nueva arriba, paginada por (p_antes, p_antes_id). Solo lectura, sin rastro.';

do $$
begin
  if has_function_privilege('anon', 'public.club_socio_visitas(uuid,int,timestamptz,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.club_socio_visitas(uuid,int,timestamptz,uuid)', 'execute') then
    raise exception '240: los permisos no quedaron como se esperaba';
  end if;
end $$;

commit;
