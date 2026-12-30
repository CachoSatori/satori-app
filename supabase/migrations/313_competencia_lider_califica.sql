-- ╔══════════════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 313 · Competencias: si el líder califica y, al terminar, cómo salió                            ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ SIN FIRMA. No se mergea ni se aplica en prod sin la firma del dueño sobre el SHA. Vía: merge → Branching.
-- Numeración: el 313 lo tenía el #658 (E15); decisión del dueño del 28-dic: se lo cede y el #658 pasa al final (R16).
--
-- Pedido del dueño (28-dic): mínimos opcionales por competencia (`minPuntos`, `minUnidades` en ventas_comps.data). Gana
-- quien tiene más puntos ENTRE LOS QUE CALIFICAN; si nadie califica no hay premio; si empatan, define gerencia.
--
-- Qué hace: reemplaza (guarda md5, R13) `pos_mi_competencia` (261). Solo si la competencia tiene algún mínimo y quien
-- mira participa, agrega:
--   · lider_califica  true/false, de la persona que ya sale en `lider_nombre` (null si no se sabe).
--   · resultado       solo terminada: 'ganador' | 'empate' | 'nadie' (null si hay participantes sin login del PoS).
--   · ganador_nombre  solo con 'ganador'. En un empate NO salen los nombres.
-- Nada más de los otros: ni unidades ajenas, ni puntos del ganador, ni quién va segundo.
-- Sin mínimos, la respuesta es la misma de hoy, byte a byte (probado contra la función vieja).
-- NO toca: tablas, políticas, permisos (misma firma: conserva los suyos), sagrados, caja (I5). Sin pg_net.
-- Vuelta atrás: scripts/sql/313_rollback.sql. Pruebas: scripts/sql/313_pruebas.sql (+ 313_pruebas.py; ROLLBACK).

begin;

do $guarda313$
begin
  if to_regprocedure('public.pos_mi_competencia(text,text,uuid)') is null
     or (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.pos_mi_competencia(text,text,uuid)'))
        is distinct from '9772db3118a48d3d4d1e94891cfa4b7a' then
    raise exception '313: pos_mi_competencia no es la de la 261 (md5 de prod = staging el 28-dic): se para sin tocar nada';
  end if;
end
$guarda313$;

create or replace function public.pos_mi_competencia(p_local text, p_comp text, p_empleado uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  k_min constant integer := 4;
  v_yo text[];
  v_c jsonb;
  v_desde date;
  v_hasta date;
  v_hoy date := (now() at time zone 'America/Costa_Rica')::date;
  v_out jsonb;
  -- 313: mínimos opcionales para calificar. Vacío, 0 o ilegible = sin mínimo (la regla de competenciaCalificacion.ts).
  v_min_pts numeric;
  v_min_uds numeric;
  v_res jsonb;
begin
  if p_empleado is not null then
    -- 261 (H3): «Ver como», solo owner: lo mismo que recibe ese empleado.
    if public.get_my_role() is distinct from 'owner' then
      raise exception 'solo el owner puede ver como otro empleado' using errcode = '42501';
    end if;
    v_yo := public._pos_rend_yo_de(p_local, p_empleado);
  else
    v_yo := public.pos_rend_yo(p_local);
  end if;
  select c.data into v_c from public.ventas_comps c where c.data->>'id' = p_comp order by c.created_at desc limit 1;
  if v_c is null then
    return jsonb_build_object('participa', false, 'motivo', 'no_existe');
  end if;
  v_desde := (v_c->>'inicio')::date;
  v_hasta := least((v_c->>'fin')::date, v_hoy);
  if v_c->>'minPuntos'   ~ '^[0-9]+([.][0-9]+)?$' then v_min_pts := nullif((v_c->>'minPuntos')::numeric, 0);   end if;
  if v_c->>'minUnidades' ~ '^[0-9]+([.][0-9]+)?$' then v_min_uds := nullif((v_c->>'minUnidades')::numeric, 0); end if;
  if v_hasta < v_desde or v_hasta - v_desde > 400 then
    return jsonb_build_object('participa', false, 'motivo', 'sin_dias');
  end if;

  with
  parts as (
    select distinct btrim(p) as nombre from jsonb_array_elements_text(coalesce(v_c->'parts', '[]'::jsonb)) p
    where nullif(btrim(p), '') is not null
  ),
  claves as (   -- participante → claves de persona (por los logins de los empleados con ese nombre)
    select pa.nombre, public.pos_persona_clave(v.login, null, p_local) as clave
    from parts pa
    join public.employees e on btrim(e.full_name) = pa.nombre
    join public.pos_login_empleado v on v.employee_id = e.id and v.principal and v.location_id = p_local   -- 252: su principal en ESTE local
  ),
  prods as (
    select upper(btrim(x->>'name')) as prod, coalesce((x->>'pts')::numeric, 1) as pts
    from jsonb_array_elements(coalesce(v_c->'prods', '[]'::jsonb)) x where jsonb_typeof(x) = 'object'
    union all
    select upper(btrim(x #>> '{}')), 1 from jsonb_array_elements(coalesce(v_c->'prods', '[]'::jsonb)) x where jsonb_typeof(x) = 'string'
  ),
  q as (select * from public.pos_rend_productos(p_local, v_desde, v_hasta)),
  puntos as (
    select pa.nombre,
           coalesce((select sum(q.q * pr.pts) from q join prods pr on pr.prod = q.prod
                     where q.clave in (select c.clave from claves c where c.nombre = pa.nombre)), 0) as pts,
           -- 313: unidades de todos los productos que participan; uno repetido en la lista se cuenta una vez.
           coalesce((select sum(q.q) from q where q.prod in (select pr.prod from prods pr)
                       and q.clave in (select c.clave from claves c where c.nombre = pa.nombre)), 0) as uds,
           exists (select 1 from claves c where c.nombre = pa.nombre and c.clave = any (v_yo)) as soy
    from parts pa
  ),
  r as (select count(*) as n, count(*) filter (where soy) as yo_n,
               max(pts) filter (where soy) as mis,
               (select count(*) from parts pa where not exists (select 1 from claves c where c.nombre = pa.nombre)) as sin_res
        from puntos),
  -- 313: quién califica y, entre esos, quiénes tienen más puntos. NUNCA sale de acá como fila.
  cal as (select p.nombre, p.pts, p.pts >= coalesce(v_min_pts, 0) and p.uds >= coalesce(v_min_uds, 0) as si from puntos p),
  arriba as (select c.nombre from cal c where c.si and c.pts = (select max(x.pts) from cal x where x.si))
  select case when r.yo_n = 0 then jsonb_build_object('participa', false, 'motivo', 'no_participa')
         else jsonb_build_object(
           'participa', true,
           'de', r.n,
           'posicion', 1 + (select count(*) from puntos where not soy and pts > r.mis),
           'mis_puntos', r.mis,
           -- Decisiones del dueño 18-nov 13:58 («A») y 15:03 («B»): el líder con su nombre y sus puntos, SIEMPRE.
           'lider_nombre', (select nombre from puntos order by pts desc, nombre limit 1),
           'lider_puntos', (select max(pts) from puntos),
           'mediana_puntos', case when r.n >= k_min then (select percentile_cont(0.5) within group (order by pts) from puntos) end,
           'sin_resolver', r.sin_res,
           'motivo', case when r.n < k_min then 'grupo_chico' end)
         end,
         jsonb_build_object('lider_califica', (   -- null: en cero y con alguien sin login del PoS, no se sabe
                         select case when c.pts > 0 or r.sin_res = 0 then c.si end from cal c order by c.pts desc, c.nombre limit 1))
         || case when v_hoy <= (v_c->>'fin')::date then '{}'::jsonb
                 -- Con un participante sin login del PoS sus ventas no se ven: no se afirma ningún resultado.
                 when r.sin_res > 0 then jsonb_build_object('resultado', null, 'ganador_nombre', null)
                 else (select jsonb_build_object(
                         'resultado', case count(*) when 0 then 'nadie' when 1 then 'ganador' else 'empate' end,
                         'ganador_nombre', case when count(*) = 1 then min(a.nombre) end) from arriba a) end
  into v_out, v_res
  from r;
  -- 313: solo con mínimos y solo a quien participa; sin mínimos, la respuesta es la de la 261.
  if (v_min_pts is not null or v_min_uds is not null) and (v_out->>'participa')::boolean then
    v_out := v_out || v_res;
  end if;
  return v_out;
end
$$;

comment on function public.pos_mi_competencia(text, text, uuid) is
  'Mig 194 (+252, +261, +313). Mi posición y mis puntos en una competencia; nombre y puntos del líder siempre (decisiones A y B, 18-nov); mediana de puntos solo con 4+ participantes. Con mínimos: si el líder califica y, terminada, ganador, empate o nadie. p_empleado: «Ver como», solo owner.';

commit;
