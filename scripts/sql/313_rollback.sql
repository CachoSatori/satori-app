-- Vuelta atrás de la 313: `pos_mi_competencia` vuelve a ser, letra por letra, la de la 261 (misma firma y permisos).
-- La app sigue andando: sin los datos nuevos, muestra del líder solo lo que se sabe por sus puntos.
-- En el mismo momento, un PR que saca el .sql de la 313 de main (si queda, Branching la reaplica). Solo con firma.
begin;

do $vuelta313$
begin
  if to_regprocedure('public.pos_mi_competencia(text,text,uuid)') is null
     or (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('public.pos_mi_competencia(text,text,uuid)'))
        is distinct from '0814f190588a07434675ba522f0ca2bf' then
    raise exception '313: pos_mi_competencia no es la de la 313: se para sin tocar nada';
  end if;
end
$vuelta313$;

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
           exists (select 1 from claves c where c.nombre = pa.nombre and c.clave = any (v_yo)) as soy
    from parts pa
  ),
  r as (select count(*) as n, count(*) filter (where soy) as yo_n,
               max(pts) filter (where soy) as mis,
               (select count(*) from parts pa where not exists (select 1 from claves c where c.nombre = pa.nombre)) as sin_res
        from puntos)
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
         end
  into v_out
  from r;
  return v_out;
end
$$;

comment on function public.pos_mi_competencia(text, text, uuid) is
  'Mig 194 (+252, +261). Mi posición y mis puntos en una competencia; nombre y puntos del líder siempre (decisiones A y B, 18-nov); mediana de puntos solo con 4+ participantes. p_empleado: «Ver como», solo owner.';

commit;
