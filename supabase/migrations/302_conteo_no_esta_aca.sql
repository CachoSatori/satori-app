-- ╔══════════════════════════════════════════════════════════════════════════════════════╗
-- ║ 302 · Al contar: «No está en este lugar»                                                ║
-- ╚══════════════════════════════════════════════════════════════════════════════════════╝
--
-- ⛔ Lleva la firma del dueño antes del merge. Pedido del dueño (21-dic): «Que pueda poner 0 o abajo del producto
-- seleccionar "no está en este lugar"». Va DESPUÉS de la 301 (la guarda lo exige).
--
-- Qué cambia:
--   · El envío trae `no_esta` (ids). No es una línea ni un 0: va a `inv_conteo_no_esta`, con quién y cuándo. Un lugar con todos
--     sus productos resueltos (número, 0 o «no está») es completo.
--   · Al fusionar parciales vale la respuesta más nueva por producto, sea número o «no está». Una más vieja no pisa y vuelve en
--     `descartadas`; si cambia la respuesta de OTRA persona o aparato, vuelve en `cambiadas`; y si reemplaza un número, queda
--     anotado (`antes`) para quien aprueba.
--   · El producto sale del lugar recién al APROBAR: `inv_conteo_aprobar(envío, p_sacar)`. Los que se dejan siguen en el lugar
--     sin número y el conteo queda a medias (no ancla): eso lo aprueba SOLO el owner (decisión del dueño, 21-dic). Un conteo con
--     0 números se aprueba solo si el lugar queda vacío (todo «no está» y todo sale). No sale un producto que después volvieron a poner o a contar ahí. Sin p_sacar (app vieja) y con respuestas «no está», no se aprueba.
--     Sin ningún lugar, el producto aparece solo en «Sin ubicar» (inv_ubicar_pendientes) y en la encuesta (269), sin tocarlas.
--   · `inv_consumo_real`: aprobado y sacado, ese lugar no pide número de ese producto esa fecha; sin otro lugar, «sin_lugar».
--   · Un envío que no cambia nada («Terminar conteo» sin contar nada nuevo) no le quita la aprobación a un lugar aprobado a medias,
--     salvo que sea completo y el lugar ya no tenga faltantes: ahí entra como completo (como en la 301). Recontar el mismo número
--     renueva su hora. Un reconteo pedido que deja el lugar sin faltantes queda completo.
--   · `inv_conteo_revision`: «dicen que no está acá» y `cambios` (respuestas de otra persona que alguien cambió ese día).
--   · El catálogo dice `acepta_no_esta`: una app nueva con una base vieja no ofrece el botón (la respuesta se perdería callada).
-- Qué NO cambia: `_inv_anclas`, `inv_stock` y `_inv_banda`; quién aprueba (301); anon, nada nuevo.
-- No toca datos, caja (cash_movements, I5), inv_movimientos ni sagrados. Sin pg_net.
-- Vuelta atrás: scripts/sql/302_rollback.sql. Pruebas y mutaciones: scripts/sql/302_pruebas.py.

begin;

-- ── 0. Guarda (los cuerpos de la 301 y la revisión de la 254) ──
do $guarda302$
declare v text;
begin
  select string_agg(f.sig, ', ') into v
    from (values
      ('public.inv_conteo_aprobar(uuid)', 'ab5d5d0d5ea4d8ae672894fb69a3db50'),
      ('public.inv_consumo_real(text,text,date,date)', '1c7d24bf6e25f3c6355f51fdec713bb9'),
      ('public._inv_conteo_guardar(text,text[],uuid,uuid,jsonb)', '81cee1ac9010b902315bc5f00aaa8cbf'),
      ('public._inv_conteo_catalogo(text,text)', 'f9ceb5458131d325c8bd076b3ebafff4'),
      ('public.inv_conteo_revision(text,text,date)', '0b650949308faec3c6d8a74ede16571a')) f(sig, huella)
    left join pg_proc p on p.oid = to_regprocedure(f.sig)
   where md5(regexp_replace(p.prosrc, '\s', '', 'g')) is distinct from f.huella;
  if v is not null then
    raise exception '302: no son las esperadas: %. Se para sin tocar nada', v;
  end if;
end $guarda302$;

-- ── 1. Tabla: la respuesta «No está en este lugar» de un envío, con quién y cuándo ──
-- estado: propuesto (sin aprobar) · sacado (se aprobó y salió del lugar) · se_queda (quien aprobó lo dejó en el lugar).
create table if not exists public.inv_conteo_no_esta (
  envio_id        uuid        not null references public.inv_conteo_envios (id),
  producto_id     uuid        not null references public.inv_productos (id),
  contado_en      timestamptz not null,
  empleado_id     uuid        not null references public.employees (id),
  dispositivo_id  uuid        references public.inv_dispositivos (id),
  perfil_id       uuid,
  antes           numeric,
  estado          text        not null default 'propuesto' check (estado in ('propuesto', 'sacado', 'se_queda')),
  resuelto_por    uuid,
  resuelto_en     timestamptz,
  primary key (envio_id, producto_id),
  constraint inv_conteo_no_esta_resuelto_ck check ((estado = 'propuesto') = (resuelto_en is null) and (resuelto_por is null) = (resuelto_en is null))
);
create index if not exists inv_conteo_no_esta_producto_idx on public.inv_conteo_no_esta (producto_id);
comment on table public.inv_conteo_no_esta is
  '302: productos que quien contó dijo que no están en ese lugar. No es una línea ni un 0. «antes»: el número que había en el conteo que reemplazó, si había. Solo por funciones.';
alter table public.inv_conteo_no_esta enable row level security;
revoke all on table public.inv_conteo_no_esta from public, anon, authenticated;   -- se lee por inv_conteo_revision
alter table public.inv_conteo_envios add column if not exists cambiadas jsonb;
comment on column public.inv_conteo_envios.cambiadas is
  '302: respuestas de otra persona o aparato que este envío cambió de número a «no está» o al revés ([{producto_id, nombre, antes}]). Null = ninguna. Se devuelven también en un reintento.';

-- ── 2. Aprobar (cuerpo de la 301 + «302»). Firma nueva: p_sacar = los que salen del lugar; null = la app no los mostró ──
drop function public.inv_conteo_aprobar(uuid);
create function public.inv_conteo_aprobar(p_envio uuid, p_sacar uuid[] default null)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare e public.inv_conteo_envios; v_n int; v_contados int; v_sin int; v_dicen uuid[]; v_quedan uuid[]; v_sin_lugar jsonb := '[]'; v_siguen jsonb := '[]'; v_sacados int := 0;
begin
  -- 302: el lugar primero (mismo orden de candados que _inv_conteo_guardar)
  perform 1 from public.inv_lugares lg where lg.id = (select x.lugar_id from public.inv_conteo_envios x where x.id = p_envio) for update;
  select * into e from public.inv_conteo_envios where id = p_envio for update;
  if not found then raise exception 'envío desconocido' using errcode = '22023'; end if;
  if ((select public.get_my_role())::text = 'owner'
          or ((select public.get_my_role())::text = 'manager' and public.puede_ver_local_estricto(e.location_id))) is not true then   -- 296: sin rol (cuenta inactiva) no pasa
    raise exception 'aprueba owner o manager del local' using errcode = '42501';
  end if;
  -- 295: el owner sí puede (decisión del dueño, 21-dic); queda quién contó y quién aprobó
  if (select public.get_my_role())::text is distinct from 'owner'
     and (e.perfil_id = auth.uid()
          or exists (select 1 from public.employees x where x.id = e.empleado_id and x.profile_id = auth.uid())) then
    raise exception 'quien contó no aprueba su propio conteo (I16)' using errcode = '42501';
  end if;
  if e.estado <> 'vigente' then raise exception 'ese envío fue reemplazado: se aprueba el último' using errcode = 'P0001'; end if;
  -- 301: un conteo a medias lo aprueba SOLO el owner (decisión del dueño, 21-dic): vale lo contado y NO ancla el área. Los
  -- de prueba, nunca.
  if e.tipo not in ('completo', 'parcial') then raise exception 'un conteo % no se aprueba (no ancla)', e.tipo using errcode = 'P0001'; end if;
  if e.tipo = 'parcial' and (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'un conteo a medias lo aprueba solo el owner: pedí que lo terminen' using errcode = '42501';
  end if;
  -- 254: con reconteo pedido se aprueba el conteo NUEVO, no el que se mandó a recontar
  if e.aprobado_en is null and e.reconteo_en is not null then
    raise exception 'se pidió reconteo de ese lugar: se aprueba el conteo nuevo' using errcode = 'P0001';
  end if;
  -- 247: un número muy distinto a la vez pasada sin confirmar no ancla
  select count(*) into v_n from public.inv_conteo_lineas l where l.envio_id = p_envio and l.fuera_banda and not l.fuera_confirmado;
  if e.aprobado_en is null and v_n > 0 then
    raise exception 'hay % número(s) muy distintos a la vez pasada sin confirmar: confirmalos o que se vuelva a contar', v_n
      using errcode = 'P0001';
  end if;
  -- 302: «dicen que no está acá». Los que ya no están en el lugar (los sacó el jefe) no se deciden: quedan como salidos. De los
  -- que siguen, quien aprueba tiene que haberlos visto: sin p_sacar (app vieja) no se aprueba.
  select coalesce(array_agg(x.producto_id), '{}'),
         coalesce(array_agg(x.producto_id) filter (where exists (select 1 from public.inv_producto_lugar pl
                    where pl.lugar_id = e.lugar_id and pl.producto_id = x.producto_id and pl.activo)), '{}')
    into v_dicen, v_quedan from public.inv_conteo_no_esta x where x.envio_id = p_envio and x.estado = 'propuesto';
  if e.aprobado_en is null and cardinality(v_quedan) > 0 and p_sacar is null then
    -- ronda 3: el texto entra por la regla «desconocido» de la app vieja (la única que pide actualizar); la nueva lo traduce a «Actualizá la app»
    raise exception 'esta app no muestra «no está en este lugar» (pedido desconocido): actualizá la app para ver % producto(s) antes de aprobar', cardinality(v_quedan) using errcode = 'P0001';
  end if;
  if e.aprobado_en is null and not (coalesce(p_sacar, '{}') <@ v_dicen) then
    raise exception 'la lista de «dicen que no está acá» cambió: actualizá y volvé a mirarla' using errcode = '22023';
  end if;
  select coalesce(array_agg(x), '{}') into v_quedan from unnest(v_quedan) x where not (x = any (coalesce(p_sacar, '{}')));
  -- dejar alguno en el lugar deja el conteo a medias: solo el owner (decisión del dueño, 21-dic)
  if e.aprobado_en is null and cardinality(v_quedan) > 0 and (select public.get_my_role())::text is distinct from 'owner' then
    raise exception 'si dejás productos en el lugar el conteo queda a medias, y a medias lo aprueba solo el owner: pedí que lo vuelvan a contar o dejáselo al dueño'
      using errcode = '42501';
  end if;
  -- 301: cuántos productos del lugar tienen número en este envío y cuántos quedan sin contar
  select count(*) into v_contados from public.inv_conteo_lineas l where l.envio_id = p_envio;
  select count(*) into v_sin from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = e.lugar_id and pl.activo and p.activo and not (pl.producto_id = any (coalesce(p_sacar, '{}')))   -- 302
     and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = p_envio and l.producto_id = pl.producto_id);
  if e.aprobado_en is null then
    -- 302: los que se sacan salen del lugar (como «Sacar», con quién y cuándo), salvo que DESPUÉS del conteo los hayan vuelto a
    -- poner ahí (reordenar no cuenta: sale y entra en el mismo instante) o los hayan contado ahí en una fecha posterior.
    -- Los que se dejan siguen en el lugar SIN número: si el conteo venía completo pasa a «a medias» (vale lo contado, no ancla).
    update public.inv_producto_lugar pl set activo = false, baja_por = auth.uid(), baja_en = now()
      from public.inv_conteo_no_esta x
     where x.envio_id = p_envio and x.producto_id = pl.producto_id and pl.lugar_id = e.lugar_id and pl.activo and pl.producto_id = any (p_sacar)
       and not exists (select 1 from public.inv_producto_lugar r
                        where r.lugar_id = e.lugar_id and r.producto_id = pl.producto_id and r.baja_en > x.contado_en
                          and not exists (select 1 from public.inv_producto_lugar s where s.lugar_id = r.lugar_id and s.producto_id = r.producto_id
                                             and s.id <> r.id and s.en <= r.baja_en and (s.baja_en is null or s.baja_en > r.baja_en)))
       and not exists (select 1 from public.inv_conteo_envios d join public.inv_conteo_lineas l on l.envio_id = d.id
                        where d.lugar_id = e.lugar_id and d.estado = 'vigente' and d.tipo <> 'prueba' and d.fecha_conteo > e.fecha_conteo
                          and l.producto_id = pl.producto_id);
    get diagnostics v_sacados = row_count;
    -- 302 · ronda 3: sin ningún número se aprueba SOLO si el lugar queda vacío (todo «no está» y todo sale): nada inventado.
    -- Si queda algún producto en el lugar (dejado, vuelto a poner o sin responder), no hay qué aprobar (se deshace todo).
    if v_contados = 0 and exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                                   where pl.lugar_id = e.lugar_id and pl.activo and p.activo) then
      raise exception 'ese conteo no tiene ningún número: no hay qué aprobar' using errcode = 'P0001';
    end if;
    select coalesce(jsonb_agg(p.nombre order by p.nombre), '[]') into v_siguen from public.inv_productos p
     where p.id = any (coalesce(p_sacar, '{}')) and exists (select 1 from public.inv_producto_lugar pl
                                                             where pl.lugar_id = e.lugar_id and pl.producto_id = p.id and pl.activo);
    update public.inv_conteo_no_esta set estado = case when producto_id = any (v_quedan) then 'se_queda' else 'sacado' end,
           resuelto_por = auth.uid(), resuelto_en = now()
     where envio_id = p_envio and estado = 'propuesto';
    if cardinality(v_quedan) > 0 then e.tipo := 'parcial'; end if;
    select coalesce(jsonb_agg(p.nombre order by p.nombre), '[]') into v_sin_lugar from public.inv_productos p
     where p.id = any (v_dicen) and p.activo
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null and lg.location_id = e.location_id);
    update public.inv_conteo_envios set aprobado_por = auth.uid(), aprobado_en = now(), tipo = e.tipo where id = p_envio;
  end if;
  return jsonb_build_object('id', p_envio, 'aprobado', true, 'tipo', e.tipo, 'contados', v_contados, 'sin_contar', v_sin,   -- 301
                            'sacados', v_sacados, 'sin_lugar', v_sin_lugar, 'siguen', v_siguen,   -- 302
                            'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                                  'habilitado_por_nombre', pr.full_name, 'habilitado_en', d.habilitado_en)
                                          from public.inv_dispositivos d left join public.profiles pr on pr.id = d.habilitado_por
                                         where d.id = e.dispositivo_id),
                            'area_anclada', exists (select 1 from public._inv_anclas(e.location_id, e.area, e.fecha_conteo) a
                                                     where a.fecha = e.fecha_conteo));
end $$;
revoke all on function public.inv_conteo_aprobar(uuid, uuid[]) from public, anon;
grant execute on function public.inv_conteo_aprobar(uuid, uuid[]) to authenticated;

-- ── 3. Guardar (cuerpo de la 301 + «302») ──
create or replace function public._inv_conteo_guardar(p_local text, p_areas text[], p_dispositivo uuid, p_perfil uuid, p_envio jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_lugar public.inv_lugares;
  v_area public.inv_conteo_areas;
  v_tipo text := coalesce(p_envio->>'tipo', 'completo');
  v_emp uuid;
  v_enviado timestamptz;
  v_fecha date;
  v_prev uuid;
  v_faltan int;
  v_previo public.inv_conteo_envios;
  v_lin jsonb;
  v_cant numeric;
  v_prod uuid;
  b record;
  v_revela boolean;
  v_vig public.inv_conteo_envios;   -- 254
  v_pedido text;                    -- 267: el tipo que pidió la pantalla
  v_prev_tipo text;                 -- 267
  v_fusion int := 0;                -- 267: líneas que se conservaron del vigente
  v_prev_rec timestamptz;           -- 267: recibido_en (reloj del servidor) del vigente que se reemplaza
  v_viejas int := 0;                -- 267: líneas que llegaron más viejas que la vigente y no pisaron
  v_reloj timestamptz;              -- 267: reloj del aparato en el momento de mandar (lo pone la pantalla en cada intento)
  v_hora timestamptz;               -- 267: hora del dato en el reloj del SERVIDOR (nunca la del aparato)
  v_no uuid[] := '{}';              -- 302: «No está en este lugar» que trae este envío
  v_otro boolean;                   -- 302: la respuesta que se cambia la dio otra persona u otro aparato
  v_cambiadas jsonb := '[]';        -- 302: número de otro ↔ «no está» (nunca callado: la pantalla avisa)
  v_cambia boolean;                 -- 302
  v_completa boolean;               -- 302 · ronda 3: con este envío el lugar queda sin faltantes
  v_descartadas jsonb := '[]';      -- 267: las líneas que no pisaron (producto y nombre), para avisar en la pantalla
begin
  begin
    v_id := (p_envio->>'id')::uuid;
    v_emp := (p_envio->>'empleado_id')::uuid;
    v_enviado := coalesce((p_envio->>'enviado_en')::timestamptz, now());
    v_reloj := (p_envio->>'reloj_aparato')::timestamptz;
  exception when others then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_id is null or v_emp is null or jsonb_typeof(p_envio->'lineas') is distinct from 'array' then
    raise exception 'envío incompleto: falta id, empleado o líneas' using errcode = '22023';
  end if;
  if v_tipo not in ('completo', 'parcial', 'prueba') then
    raise exception 'tipo de envío desconocido: %', v_tipo using errcode = '22023';
  end if;

  -- 302: respuestas «No está en este lugar» (ids). No son líneas: nunca viajan como cantidad 0.
  begin
    if jsonb_typeof(coalesce(p_envio->'no_esta', '[]'::jsonb)) <> 'array' then raise exception 'no_esta'; end if;
    select coalesce(array_agg(distinct x::uuid), '{}') into v_no from jsonb_array_elements_text(coalesce(p_envio->'no_esta', '[]'::jsonb)) x;
  exception when others then
    raise exception 'una respuesta «no está» no se puede leer' using errcode = '22023';
  end;
  if exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where lower(x->>'producto_id') = any (v_no::text[])) then
    raise exception 'un producto viene con número y como «no está»: elegí una sola' using errcode = '22023';
  end if;

  -- reintento: el mismo id ya entró → se devuelve lo guardado, sin duplicar
  select * into v_previo from public.inv_conteo_envios where id = v_id for update;
  if found then
    if v_previo.location_id <> p_local or v_previo.lugar_id is distinct from (p_envio->>'lugar_id')::uuid then
      raise exception 'ese id de envío ya se usó para otro lugar' using errcode = '23505';
    end if;
    -- 247: el mismo origen (mismo aparato o misma sesión) confirma «Sí, son N» de las líneas fuera de banda, si N es el
    -- mismo que quedó guardado. Otro origen solo ve «repetido».
    if v_previo.dispositivo_id is not distinct from p_dispositivo and v_previo.perfil_id is not distinct from p_perfil then
      v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_previo.area);
      begin
        update public.inv_conteo_lineas l set fuera_confirmado = true
          from jsonb_array_elements(p_envio->'lineas') x
         where l.envio_id = v_id and l.fuera_banda and not l.fuera_confirmado
           and l.producto_id::text = lower(x->>'producto_id')
           and coalesce((x->>'fuera_confirmado')::boolean, false)
           and l.cantidad = (x->>'cantidad')::numeric;
      exception when invalid_text_representation or numeric_value_out_of_range then
        raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
      end;
      return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                                'fecha_conteo', v_previo.fecha_conteo, 'cambiadas', coalesce(v_previo.cambiadas, '[]'::jsonb), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela),
                                'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
    end if;
    return jsonb_build_object('id', v_previo.id, 'repetido', true, 'tipo', v_previo.tipo, 'estado', v_previo.estado,
                              'fecha_conteo', v_previo.fecha_conteo, 'cambiadas', coalesce(v_previo.cambiadas, '[]'::jsonb), 'a_confirmar', '[]'::jsonb,
                              'descartadas', coalesce(v_previo.descartadas, '[]'::jsonb));   -- 271
  end if;

  select * into v_lugar from public.inv_lugares where id = (p_envio->>'lugar_id')::uuid for update;
  if not found or v_lugar.location_id <> p_local or v_lugar.baja_en is not null then
    raise exception 'el lugar no existe en este local' using errcode = '42501';
  end if;
  if not (v_lugar.area = any (p_areas)) then
    raise exception 'este aparato no está habilitado para el área %', v_lugar.area using errcode = '42501';
  end if;
  select * into v_area from public.inv_conteo_areas where location_id = p_local and area = v_lugar.area and activo;
  if not found then
    raise exception 'el área % no está habilitada para contar en este local', v_lugar.area using errcode = 'P0001';
  end if;
  -- 247: el aparato ya está limitado a sus áreas; con sesión, la vez pasada solo de un área que ve (_inv_ve_vez_pasada)
  v_revela := p_dispositivo is not null or public._inv_ve_vez_pasada(p_local, v_lugar.area);
  if not exists (select 1 from public._inv_conteo_empleados(p_local) x where x.id = v_emp) then
    raise exception 'el nombre elegido no es un empleado activo de este local' using errcode = '42501';
  end if;

  -- 267: la hora del dato NO sale del reloj del aparato (una tablet adelantada o atrasada descartaba correcciones de
  -- otro). Es la hora del servidor al recibir menos lo que el dato esperó en el aparato (cola sin señal), medido con el
  -- MISMO reloj del aparato: reloj_aparato (al mandar) − enviado_en (al guardar). El desfase del aparato se cancela.
  -- Sin reloj_aparato (pantalla vieja en caché): enviado_en, nunca más adelante que el servidor.
  -- 271: un reloj absurdo (año 290000, infinito o más de un año de espera) es un envío ilegible, no un error de rango
  begin
    v_hora := case when p_envio->>'enviado_en' is null then now()
                   when v_reloj is null then least(v_enviado, now())
                   else now() - greatest(v_reloj - v_enviado, interval '0') end;
  exception when datetime_field_overflow or interval_field_overflow then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end;
  if v_hora is null or not isfinite(v_hora) or v_hora < now() - interval '366 days' then
    raise exception 'envío ilegible (id, empleado o fecha)' using errcode = '22023';
  end if;
  if v_enviado > now() + interval '5 minutes' then v_enviado := now(); end if;
  v_fecha := public._inv_conteo_fecha((v_hora at time zone 'America/Costa_Rica')::date);
  if public._inv_hoy_cr() > v_fecha + 1 then
    raise exception 'la fecha de conteo % ya cerró (se puede enviar hasta el día siguiente)', v_fecha using errcode = 'P0001';
  end if;
  if v_tipo <> 'prueba' and v_fecha < v_area.arranque then
    raise exception 'antes del arranque del área (%) no entra ningún conteo', v_area.arranque using errcode = 'P0001';
  end if;

  -- líneas: producto activo asignado a ESTE lugar, número legible; vacío no se manda (no es cero)
  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    begin
      v_prod := (v_lin->>'producto_id')::uuid;
      v_cant := (v_lin->>'cantidad')::numeric;
    exception when others then
      raise exception 'una línea no se puede leer (producto o cantidad)' using errcode = '22023';
    end;
    if v_prod is null or v_cant is null then
      raise exception 'una línea viene vacía: vacío no es cero, no se manda' using errcode = '22023';
    end if;
    if not exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                    where pl.lugar_id = v_lugar.id and pl.producto_id = v_prod and pl.activo and p.activo
                      and p.location_id = p_local) then
      raise exception 'un producto no está en este lugar: actualizá la lista y volvé a enviar' using errcode = '22023';
    end if;
  end loop;

  -- 302: solo cuentan los productos que siguen en el lugar (si ya no están, no hay nada que responder)
  select coalesce(array_agg(x), '{}') into v_no from unnest(v_no) x
   where exists (select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = v_lugar.id and pl.producto_id = x and pl.activo and p.activo);

  -- completo al que le faltan productos del lugar → se guarda como parcial (nada se pierde; un parcial no ancla)
  select count(*) into v_faltan
    from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
   where pl.lugar_id = v_lugar.id and pl.activo and p.activo
     and not (pl.producto_id = any (v_no))   -- 302
     and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id);
  v_pedido := v_tipo;
  if v_tipo = 'completo' and v_faltan > 0 then v_tipo := 'parcial'; end if;

  -- 301: un aprobado A MEDIAS no cierra el lugar: se puede seguir contando. El envío nuevo lo reemplaza, conserva lo
  -- contado (fusión de la 267) y entra SIN aprobar (aprobado_* no se copia).
  -- 254: lo aprobado no se pisa. Solo un «Pedir reconteo» del encargado (owner o manager del local) lo deja reemplazar.
  if v_tipo <> 'prueba' then
    select * into v_vig from public.inv_conteo_envios
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
     for update;
    if found and v_vig.aprobado_en is not null and v_vig.tipo <> 'parcial' and v_vig.reconteo_en is null then
      raise exception 'ese lugar ya tiene un conteo aprobado del %: no se vuelve a contar salvo que el encargado pida reconteo', v_fecha
        using errcode = 'P0001';
    end if;
    -- 256: el reconteo de un APROBADO tiene que ser completo. Un parcial no ancla: si reemplazara al aprobado, el lugar
    -- quedaría sin ancla hasta que llegue un completo. El aprobado sigue valiendo hasta que llegue el completo.
    if found and v_vig.aprobado_en is not null and v_vig.tipo <> 'parcial' and v_vig.reconteo_en is not null and v_tipo = 'parcial' then
      raise exception 'el reconteo de un lugar ya aprobado se manda completo (todos los productos, con «Enviar»): hasta entonces sigue valiendo el aprobado'
        using errcode = 'P0001';
    end if;
  end if;

  -- 302: sobre un lugar aprobado A MEDIAS, un envío que no cambia ningún número ni respuesta («Terminar conteo» sin contar nada
  -- nuevo, o algo viejo que llega tarde) no lo reemplaza: la aprobación sigue. Con reconteo pedido sí entra (es la confirmación).
  if v_tipo <> 'prueba' and v_vig.id is not null and v_vig.tipo = 'parcial' and v_vig.aprobado_en is not null and v_vig.reconteo_en is null then
    select coalesce(jsonb_agg(jsonb_build_object('producto_id', r.producto_id, 'nombre', p.nombre)) filter (where not r.igual and r.vieja), '[]'),
           coalesce(bool_or(not r.igual and not r.vieja), false)
      into v_descartadas, v_cambia
      from (select y.producto_id,
                   coalesce(case when y.cantidad is null then coalesce(x.estado in ('propuesto', 'sacado'), false)
                        else l.cantidad = y.cantidad and l.cerradas is not distinct from y.cerradas and l.fraccion is not distinct from y.fraccion end, false) as igual,
                   coalesce(coalesce(l.contado_en, v_vig.recibido_en) > v_hora and l.producto_id is not null
                            or x.estado = 'propuesto' and x.contado_en > v_hora, false) as vieja
              from (select (z->>'producto_id')::uuid as producto_id, (z->>'cantidad')::numeric as cantidad, (z->>'cerradas')::numeric as cerradas,
                           (z->>'fraccion')::numeric as fraccion from jsonb_array_elements(p_envio->'lineas') z
                    union all select z, null, null, null from unnest(v_no) z) y
              left join public.inv_conteo_lineas l on l.envio_id = v_vig.id and l.producto_id = y.producto_id
              left join public.inv_conteo_no_esta x on x.envio_id = v_vig.id and x.producto_id = y.producto_id) r
      join public.inv_productos p on p.id = r.producto_id;
    -- ronda 3: pero si con este envío el lugar ya no tiene faltantes y se pidió completo («Sí, terminé» después de contar
    -- todo con «Guardar y seguir», o el jefe sacó el único que faltaba), entra como en la 301: reemplaza y queda completo.
    v_completa := v_pedido = 'completo' and not exists (
      select 1 from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
       where pl.lugar_id = v_lugar.id and pl.activo and p.activo
         and not (pl.producto_id = any (v_no))
         and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id)
         and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_vig.id and l.producto_id = pl.producto_id)
         and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_vig.id and x.producto_id = pl.producto_id and x.estado = 'propuesto'));
    if not v_cambia and not v_completa then
      -- ronda 3: recontar el MISMO número renueva su hora: un envío atrasado de otra tablet no lo pisa
      update public.inv_conteo_lineas l set contado_en = v_hora
        from jsonb_array_elements(p_envio->'lineas') z
       where l.envio_id = v_vig.id and l.producto_id = (z->>'producto_id')::uuid and l.cantidad = (z->>'cantidad')::numeric
         and l.cerradas is not distinct from (z->>'cerradas')::numeric and l.fraccion is not distinct from (z->>'fraccion')::numeric
         and coalesce(l.contado_en, v_vig.recibido_en) < v_hora;
      return jsonb_build_object('id', v_id, 'repetido', false, 'sin_cambios', true, 'tipo', v_vig.tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                                'faltan', v_faltan, 'reemplazo_a', null, 'fusionadas', 0, 'viejas', jsonb_array_length(v_descartadas),
                                'descartadas', v_descartadas, 'cambiadas', '[]'::jsonb, 'reconteo', false, 'a_confirmar', '[]'::jsonb);
    end if;
    v_descartadas := '[]';
  end if;

  if v_tipo <> 'prueba' then
    update public.inv_conteo_envios set estado = 'reemplazado', reemplazado_por = v_id
     where lugar_id = v_lugar.id and fecha_conteo = v_fecha and estado = 'vigente' and tipo <> 'prueba'
    returning id, tipo, recibido_en into v_prev, v_prev_tipo, v_prev_rec;
  end if;

  -- 267: un parcial NO borra lo ya contado. Si reemplaza a un vigente del mismo lugar y día, lo tecleado ahora pisa solo
  -- esos productos y los demás se conservan (copiados del vigente, si siguen activos en el lugar). Lo aprobado completo nunca
  -- llega acá (254/256 lo rechazan arriba). Si con lo conservado no falta ninguno y se pidió «Enviar» o lo de antes ya
  -- era completo, queda completo; si no, sigue parcial.
  if v_tipo = 'parcial' and v_prev is not null then
    select count(*) into v_faltan
      from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
     where pl.lugar_id = v_lugar.id and pl.activo and p.activo
       and not exists (select 1 from jsonb_array_elements(p_envio->'lineas') x where (x->>'producto_id')::uuid = pl.producto_id)
       and not (pl.producto_id = any (v_no))   -- 302
       and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = pl.producto_id and x.estado = 'propuesto')
       and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = pl.producto_id);
    -- ronda 3: también si el encargado pidió reconteo (un reconteo de un lugar a medias que ya tiene todo, no queda a medias)
    if v_faltan = 0 and (v_pedido = 'completo' or v_prev_tipo = 'completo' or v_vig.reconteo_en is not null) then v_tipo := 'completo'; end if;
  end if;

  insert into public.inv_conteo_envios (id, location_id, area, lugar_id, fecha_conteo, empleado_id, dispositivo_id,
                                        perfil_id, tipo, enviado_en)
  values (v_id, p_local, v_lugar.area, v_lugar.id, v_fecha, v_emp, p_dispositivo, p_perfil, v_tipo, v_enviado);

  for v_lin in select * from jsonb_array_elements(p_envio->'lineas') loop
    v_prod := (v_lin->>'producto_id')::uuid;
    v_cant := (v_lin->>'cantidad')::numeric;
    -- 267: si la línea vigente de este producto es MÁS NUEVA que este dato (llegó tarde), no se pisa: se copia abajo y se
    -- devuelve en «descartadas» (la pantalla avisa: nada se descarta en silencio)
    if v_prev is not null and exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod
                                         and coalesce(l.contado_en, v_prev_rec) > v_hora
                                      union all   -- 302: un «no está» más nuevo tampoco se pisa
                                      select 1 from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = v_prod
                                         and x.estado = 'propuesto' and x.contado_en > v_hora) then
      v_viejas := v_viejas + 1;
      v_descartadas := v_descartadas || jsonb_build_object('producto_id', v_prod,
                         'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
      continue;
    end if;
    select * into b from public._inv_banda(v_lugar.id, v_prod);
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado, contado_en)
    values (v_id, v_prod, v_cant, (v_lin->>'cerradas')::numeric, (v_lin->>'fraccion')::numeric,
            coalesce((v_lin->>'gramos_confirmado')::boolean, false),
            coalesce(b.minimo is not null and (v_cant < b.minimo or v_cant > b.maximo), false),
            coalesce((v_lin->>'fuera_confirmado')::boolean, false), v_hora);
    if exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = v_prod and x.estado = 'propuesto'   -- 302
                  and (x.dispositivo_id, x.perfil_id, x.empleado_id) is distinct from (p_dispositivo, p_perfil, v_emp)) then
      v_cambiadas := v_cambiadas || jsonb_build_object('producto_id', v_prod, 'antes', null, 'ahora', v_cant,
                       'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
    end if;
  end loop;

  -- 302: «No está en este lugar». Misma regla de hora que un número: más viejo que lo vigente no pisa (vuelve en
  -- «descartadas»). Si reemplaza un número, queda anotado cuál era (`antes`) para quien aprueba.
  foreach v_prod in array v_no loop
    if exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod and coalesce(l.contado_en, v_prev_rec) > v_hora) then
      v_viejas := v_viejas + 1;
      v_descartadas := v_descartadas || jsonb_build_object('producto_id', v_prod,
                         'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
      continue;
    end if;
    select l.cantidad into v_cant from public.inv_conteo_lineas l where l.envio_id = v_prev and l.producto_id = v_prod;
    if found then
      -- quién puso ese número: hacia atrás por los envíos reemplazados mientras la línea sea la misma (la fusión la copia)
      with recursive o as (
        select e.id, e.dispositivo_id, e.perfil_id, e.empleado_id, 1 as n, l.cantidad, coalesce(l.contado_en, e.recibido_en) as en
          from public.inv_conteo_envios e join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = v_prod where e.id = v_prev
        union all
        select e.id, e.dispositivo_id, e.perfil_id, e.empleado_id, o.n + 1, l.cantidad, o.en
          from o join public.inv_conteo_envios e on e.reemplazado_por = o.id
          join public.inv_conteo_lineas l on l.envio_id = e.id and l.producto_id = v_prod and l.cantidad = o.cantidad
                                         and coalesce(l.contado_en, e.recibido_en) = o.en
         where o.n < 200)
      select (o.dispositivo_id, o.perfil_id, o.empleado_id) is distinct from (p_dispositivo, p_perfil, v_emp) into v_otro from o order by o.n desc limit 1;
    else v_otro := false; end if;
    if v_otro then
      v_cambiadas := v_cambiadas || jsonb_build_object('producto_id', v_prod, 'antes', v_cant, 'ahora', null,
                       'nombre', (select p.nombre from public.inv_productos p where p.id = v_prod));
    end if;
    insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, perfil_id, antes)
    values (v_id, v_prod, v_hora, v_emp, p_dispositivo, p_perfil,
            coalesce(v_cant, (select x.antes from public.inv_conteo_no_esta x where x.envio_id = v_prev and x.producto_id = v_prod and x.estado = 'propuesto')));
  end loop;

  -- 271: las que no pisaron quedan anotadas en el envío, para devolverlas también en un reintento con el mismo id
  if v_viejas > 0 then
    update public.inv_conteo_envios set descartadas = v_descartadas where id = v_id;
  end if;
  if v_cambiadas <> '[]'::jsonb then
    update public.inv_conteo_envios set cambiadas = v_cambiadas where id = v_id;   -- 302
  end if;

  -- 267: lo que el vigente ya tenía y no vino ahora, se conserva tal cual (con su banda y su confirmación)
  if v_prev is not null and v_tipo <> 'prueba' then
    insert into public.inv_conteo_lineas (envio_id, producto_id, cantidad, cerradas, fraccion, gramos_confirmado,
                                          fuera_banda, fuera_confirmado, contado_en)
    select v_id, l.producto_id, l.cantidad, l.cerradas, l.fraccion, l.gramos_confirmado, l.fuera_banda, l.fuera_confirmado,
           coalesce(l.contado_en, v_prev_rec)
      from public.inv_conteo_lineas l
      join public.inv_producto_lugar pl on pl.lugar_id = v_lugar.id and pl.producto_id = l.producto_id and pl.activo
      join public.inv_productos p on p.id = l.producto_id and p.activo
     where l.envio_id = v_prev
       and not exists (select 1 from public.inv_conteo_no_esta x where x.envio_id = v_id and x.producto_id = l.producto_id)   -- 302
       and not exists (select 1 from public.inv_conteo_lineas n where n.envio_id = v_id and n.producto_id = l.producto_id);
    get diagnostics v_fusion = row_count;
    -- 302: y los «no está» sin aprobar que nadie contestó de nuevo, con su autor; los ya sacados al aprobar, como rastro
    insert into public.inv_conteo_no_esta (envio_id, producto_id, contado_en, empleado_id, dispositivo_id, perfil_id, antes, estado, resuelto_por, resuelto_en)
    select v_id, x.producto_id, x.contado_en, x.empleado_id, x.dispositivo_id, x.perfil_id, x.antes, x.estado, x.resuelto_por, x.resuelto_en
      from public.inv_conteo_no_esta x
     where x.envio_id = v_prev
       and not exists (select 1 from public.inv_conteo_lineas l where l.envio_id = v_id and l.producto_id = x.producto_id)
       and not exists (select 1 from public.inv_conteo_no_esta y where y.envio_id = v_id and y.producto_id = x.producto_id)
       -- un «no está» viaja aunque el jefe ya haya sacado el producto; un «sacado», mientras no lo vuelvan a poner
       and (x.estado = 'propuesto'
            or x.estado = 'sacado' and not exists (select 1 from public.inv_producto_lugar pl
                                                    where pl.lugar_id = v_lugar.id and pl.producto_id = x.producto_id and pl.activo));
  end if;

  return jsonb_build_object('id', v_id, 'repetido', false, 'tipo', v_tipo, 'estado', 'vigente', 'fecha_conteo', v_fecha,
                            'faltan', v_faltan, 'reemplazo_a', v_prev, 'fusionadas', v_fusion, 'viejas', v_viejas, 'descartadas', v_descartadas, 'cambiadas', v_cambiadas, 'reconteo', coalesce(v_vig.reconteo_en is not null, false), 'a_confirmar', public._inv_conteo_a_confirmar(v_id, v_revela));
end $$;

-- ── 4. Catálogo para contar (cuerpo de la 301 + «302») ──
create or replace function public._inv_conteo_catalogo(p_local text, p_area text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  a public.inv_conteo_areas;
  v_hoy date := public._inv_hoy_cr();
  v_fecha date := public._inv_conteo_fecha(public._inv_hoy_cr());
begin
  select * into a from public.inv_conteo_areas where location_id = p_local and area = p_area and activo;
  if not found then
    raise exception 'el área % no está habilitada para contar en este local', p_area using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'local', p_local, 'area', p_area, 'hoy', v_hoy, 'fecha_conteo', v_fecha,
    'abierta', v_fecha >= a.arranque and v_hoy <= v_fecha + 1,
    'acepta_no_esta', true,   -- 302: esta base guarda «No está en este lugar» (la app lo ofrece solo si viene)
    'empleados', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'nombre', x.nombre) order by x.nombre, x.id)
                             from public._inv_conteo_empleados(p_local) x), '[]'::jsonb),
    'lugares', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', lg.id, 'nombre', lg.nombre, 'orden', lg.orden,
               'envio', (select jsonb_build_object('tipo', e.tipo, 'aprobado', e.aprobado_en is not null and e.tipo <> 'parcial', -- 301: «aprobado» = lugar cerrado; a medias se sigue contando
                                                  
                                                   'reconteo', e.reconteo_en is not null, 'reconteo_motivo', e.reconteo_motivo, -- 254
                                                   -- 267: lo ya contado hoy (sin aprobar), para que la pantalla lo muestre al reabrir
                                                   'lineas', case when e.aprobado_en is null or e.tipo = 'parcial' then coalesce((
                                                     select jsonb_agg(jsonb_build_object('producto_id', l.producto_id,
                                                              'cantidad', l.cantidad, 'cerradas', l.cerradas, 'fraccion', l.fraccion,
                                                              'gramos_confirmado', l.gramos_confirmado,
                                                              'fuera_confirmado', l.fuera_confirmado) order by l.producto_id)
                                                       from public.inv_conteo_lineas l where l.envio_id = e.id), '[]'::jsonb)
                                                     else '[]'::jsonb end,
                                                   -- 302: los que hoy ya respondieron «No está en este lugar» (sin aprobar)
                                                   'no_esta', coalesce((select jsonb_agg(x.producto_id order by x.producto_id) from public.inv_conteo_no_esta x
                                                                         where x.envio_id = e.id and x.estado = 'propuesto'), '[]'::jsonb))
                           from public.inv_conteo_envios e
                          where e.lugar_id = lg.id and e.fecha_conteo = v_fecha and e.estado = 'vigente' and e.tipo <> 'prueba'),
               'productos', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'unidad', p.unidad, 'orden', pl.orden,
                                                    -- 285: el contenido del paquete, para «ud · 5 kg» y «¿contaste en gramos?»
                                                    'unidad_base', p.unidad_base, 'contenido_base', p.contenido_base)
                                  order by pl.orden, p.nombre, p.id)
                   from public.inv_producto_lugar pl join public.inv_productos p on p.id = pl.producto_id
                  where pl.lugar_id = lg.id and pl.activo and p.activo), '[]'::jsonb))
             order by lg.orden, lg.nombre, lg.id)
        from public.inv_lugares lg
       where lg.location_id = p_local and lg.area = p_area and lg.baja_en is null), '[]'::jsonb));
end $$;

-- ── 5. Revisión (cuerpo de la 254 + «302») ──
create or replace function public.inv_conteo_revision(p_local text, p_area text, p_fecha date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso a los conteos de este local' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'lugar_id', e.lugar_id, 'lugar', lg.nombre, 'tipo', e.tipo, 'estado', e.estado,
             'enviado_en', e.enviado_en, 'recibido_en', e.recibido_en,
             'conto', (select x.nombre from public._inv_conteo_empleados(p_local) x where x.id = e.empleado_id),
             'empleado_id', e.empleado_id,
             'origen', case when e.dispositivo_id is not null then 'aparato' else 'sesion' end,
             'sesion', (select jsonb_build_object('id', pr.id, 'nombre', pr.full_name) from public.profiles pr where pr.id = e.perfil_id),
             'aparato', (select jsonb_build_object('nombre', d.nombre, 'habilitado_por', d.habilitado_por,
                                                   'habilitado_por_nombre', ph.full_name, 'habilitado_en', d.habilitado_en)
                           from public.inv_dispositivos d left join public.profiles ph on ph.id = d.habilitado_por
                          where d.id = e.dispositivo_id),
             'aprobado_por', (select jsonb_build_object('id', pa.id, 'nombre', pa.full_name) from public.profiles pa where pa.id = e.aprobado_por),
             'aprobado_en', e.aprobado_en,
             'reconteo', case when e.reconteo_en is not null then jsonb_build_object(            -- 254
                           'motivo', e.reconteo_motivo, 'en', e.reconteo_en,
                           'por', (select jsonb_build_object('id', pq.id, 'nombre', pq.full_name) from public.profiles pq where pq.id = e.reconteo_por)) end,
             'lineas', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id),
             -- 302: «Dicen que no está acá»: quién, cuándo, qué número había (si había) y en cuántos otros lugares está
             'no_esta', coalesce((select jsonb_agg(jsonb_build_object('producto_id', x.producto_id, 'nombre', p.nombre, 'estado', x.estado,
                                    'antes', x.antes, 'en', x.contado_en,
                                    'en_lugar', exists (select 1 from public.inv_producto_lugar pl where pl.lugar_id = e.lugar_id
                                                          and pl.producto_id = x.producto_id and pl.activo),
                                    'quien', (select y.nombre from public._inv_conteo_empleados(p_local) y where y.id = x.empleado_id),
                                    'otros_lugares', (select count(*) from public.inv_producto_lugar pl join public.inv_lugares o on o.id = pl.lugar_id
                                                       where pl.producto_id = x.producto_id and pl.activo and o.baja_en is null
                                                         and o.location_id = p_local and o.id <> e.lugar_id)) order by p.nombre, p.id)
                                    from public.inv_conteo_no_esta x join public.inv_productos p on p.id = x.producto_id
                                   where x.envio_id = e.id), '[]'::jsonb),
             -- 302: respuestas de otra persona que alguien cambió ese día en ese lugar, aunque haya envíos en el medio
             'cambios', case when e.estado = 'vigente' then coalesce((
                select jsonb_agg(c || jsonb_build_object('quien', (select y.nombre from public._inv_conteo_empleados(p_local) y where y.id = o.empleado_id),
                                                         'en', o.recibido_en) order by o.recibido_en, c->>'nombre')
                  from public.inv_conteo_envios o cross join lateral jsonb_array_elements(coalesce(o.cambiadas, '[]'::jsonb)) c
                 where o.lugar_id = e.lugar_id and o.fecha_conteo = e.fecha_conteo and o.tipo <> 'prueba'), '[]'::jsonb) else '[]'::jsonb end,
             'fuera_banda', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda),
             'a_confirmar', (select count(*) from public.inv_conteo_lineas l where l.envio_id = e.id and l.fuera_banda and not l.fuera_confirmado))
           order by lg.orden, lg.nombre, e.recibido_en)
      from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and e.area = p_area and e.fecha_conteo = p_fecha
       and e.origen = 'app'), '[]'::jsonb);                     -- 249: los importados no se revisan ni se aprueban
end $$;

-- ── 6. Consumo real (cuerpo de la 301 + «302») ──
create or replace function public.inv_consumo_real(p_local text, p_area text, p_desde date default null, p_hasta date default null)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_hoy date := public._inv_hoy_cr();
  v_a date;
  v_b date;
  v_res jsonb;
begin
  if not public._inv_conteo_gerencia(p_local) then
    raise exception 'sin acceso al consumo de este local' using errcode = '42501';
  end if;
  if p_local is null then                     -- RC-8: ningún local por defecto (el owner sin local no ve «todos»)
    raise exception 'falta el local' using errcode = '22023';
  end if;
  if p_area is null or p_area not in ('barra', 'cocina') then
    raise exception 'área desconocida' using errcode = '22023';
  end if;

  -- B: la pedida o la última fecha del área con algún envío COMPLETO que sirve (vigente y aprobado o importado). 301: un
  -- aprobado a medias no corre la fecha por defecto; solo si el área no tiene ninguna fecha con completos se usa la suya.
  -- A mano (p_desde, p_hasta) se elige cualquiera.
  v_b := coalesce(p_hasta, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo <= v_hoy and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  -- A: la pedida o la anterior a B con algún envío que sirve
  v_a := coalesce(p_desde, (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'completo' and (e.aprobado_en is not null or e.origen = 'importado')), (
    select max(e.fecha_conteo) from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id   -- 301
     where e.location_id = p_local and lg.area = p_area and e.fecha_conteo < v_b and e.estado = 'vigente'
       and e.tipo = 'parcial' and e.aprobado_en is not null));
  if v_a is not null and v_b is not null and v_a >= v_b then
    raise exception 'el período va de un conteo a otro POSTERIOR' using errcode = '22023';
  end if;

  with
  fx as (                    -- las dos fechas del período (A puede faltar: primer conteo)
    select 'a'::text as k, v_a as f where v_a is not null
    union all select 'b', v_b where v_b is not null),
  lug as (                   -- lugares vigentes del local en cada fecha (regla de _inv_anclas), de cualquier área
    select lg.id, lg.area, lg.nombre, fx.k, fx.f
      from public.inv_lugares lg cross join fx
     where lg.location_id = p_local
       and coalesce(lg.vigente_desde, lg.creado_en) < ((fx.f + 2)::timestamp at time zone 'America/Costa_Rica')
       and (lg.baja_en is null or lg.baja_en >= (fx.f::timestamp at time zone 'America/Costa_Rica'))),
  env as (                   -- el envío que vale de cada lugar en cada fecha: el vigente que no es de prueba
    select distinct on (e.lugar_id, fx.k) e.id, e.lugar_id, fx.k, e.tipo,
           (e.aprobado_en is not null or e.origen = 'importado') as aprobado
      from public.inv_conteo_envios e join fx on e.fecha_conteo = fx.f
     where e.location_id = p_local and e.estado = 'vigente' and e.tipo <> 'prueba'
     order by e.lugar_id, fx.k, e.recibido_en desc),
  lin as (
    select env.k, env.lugar_id, l.producto_id, l.cantidad
      from env join public.inv_conteo_lineas l on l.envio_id = env.id),
  noe as (                   -- 302: «no está en este lugar», aprobado (sacado): ese lugar no pide número de ese producto esa fecha
    select env.k, env.lugar_id, x.producto_id from env join public.inv_conteo_no_esta x on x.envio_id = env.id
     where env.aprobado and x.estado = 'sacado'),
  asig as (                  -- lugares de cada producto en cada fecha: asignado ese día, o con línea en el envío de ese día
    select pl.producto_id, lug.id as lugar_id, lug.k
      from public.inv_producto_lugar pl join lug on lug.id = pl.lugar_id
     where pl.location_id = p_local
       and (pl.en < ((lug.f + 2)::timestamp at time zone 'America/Costa_Rica') or pl.origen_id is not null)
       and ((pl.baja_en is null and pl.activo) or pl.baja_en >= (lug.f::timestamp at time zone 'America/Costa_Rica'))
    union
    select lin.producto_id, lin.lugar_id, lin.k from lin join lug on lug.id = lin.lugar_id and lug.k = lin.k),
  est as (                   -- estado de cada lugar de cada producto en cada fecha
    select a.producto_id, a.k, lug.nombre, lug.area, li.cantidad,
           case when nx.producto_id is not null and li.producto_id is null then 'no_esta'   -- 302
                when e.id is null then 'sin_contar'
                when e.tipo <> 'completo' and not e.aprobado then 'a_medias'
                when not e.aprobado then 'sin_aprobar'
                when li.producto_id is null and e.tipo <> 'completo' then 'sin_contar'   -- 301: aprobado a medias, y este no se contó
                when li.producto_id is null then 'sin_linea'
                else 'ok' end as estado,
           coalesce(e.tipo <> 'completo' and e.aprobado, false) as lugar_a_medias   -- 301
      from asig a
      join lug on lug.id = a.lugar_id and lug.k = a.k
      left join env e on e.lugar_id = a.lugar_id and e.k = a.k
      left join lin li on li.lugar_id = a.lugar_id and li.k = a.k and li.producto_id = a.producto_id
      left join noe nx on nx.lugar_id = a.lugar_id and nx.k = a.k and nx.producto_id = a.producto_id),
  tot as (                   -- total contado por producto y fecha: solo con TODOS sus lugares «ok» (D-RC-5 a)
    select producto_id, k,
           case when bool_and(estado = 'ok') filter (where estado <> 'no_esta') then sum(cantidad) end as total,   -- 302: sin ningún otro lugar, null (nunca cero)
           count(*) filter (where estado <> 'no_esta') as lugares,
           bool_and(estado = 'no_esta') as sin_lugar,   -- 302
           array_agg(distinct area) as areas,
           coalesce(jsonb_agg(jsonb_build_object('lugar', nombre, 'estado', estado)
                                       || case when lugar_a_medias then '{"a_medias": true}'::jsonb else '{}'::jsonb end order by nombre)
                      filter (where estado not in ('ok', 'no_esta')), '[]'::jsonb) as faltan
      from est group by producto_id, k),
  prods as (                 -- productos del área: con lugar activo del área hoy, o con un lugar del área en A o en B
    select pl.producto_id from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
     where pl.activo and lg.location_id = p_local and lg.area = p_area and lg.baja_en is null
    union
    select producto_id from est where area = p_area),
  flu as (                   -- [A, B): compras y NC vigentes suman; «a confirmar» aparte; otro tipo vigente = sin regla
    select m.producto_id,
           coalesce(sum(m.cantidad) filter (where m.estado = 'vigente' and m.tipo in ('compra', 'nc')), 0) as neto,
           count(*) filter (where m.estado = 'vigente' and m.tipo not in ('compra', 'nc')) as sin_regla,
           count(*) filter (where m.estado = 'a_confirmar') as a_confirmar
      from public.inv_movimientos m join prods pr on pr.producto_id = m.producto_id
     where v_a is not null and m.location_id = p_local
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
     group by m.producto_id),
  fil as (
    select p.id, p.nombre, p.unidad,
           ta.total as habia, tb.total as quedo,
           case when v_a is not null then round(coalesce(f.neto, 0), 4) end as entro,
           coalesce(f.sin_regla, 0) as sin_regla, coalesce(f.a_confirmar, 0) as a_confirmar,
           ta.faltan as faltan_a, tb.faltan as faltan_b, ta.lugares as lugares_a, tb.lugares as lugares_b,
           coalesce(tb.sin_lugar, false) as sin_lugar_b, coalesce(ta.sin_lugar, false) as sin_lugar_a,   -- 302
           (select array_agg(distinct x order by x) from unnest(coalesce(ta.areas, '{}') || coalesce(tb.areas, '{}')) x
             where x <> p_area) as otras_areas,
           case when ta.total is not null and tb.total is not null and coalesce(f.sin_regla, 0) = 0
                then round(ta.total + coalesce(f.neto, 0) - tb.total, 4) end as se_gasto,
           c.costo, c.fuente
      from prods pr
      join public.inv_productos p on p.id = pr.producto_id and p.location_id = p_local
      left join tot ta on ta.producto_id = p.id and ta.k = 'a'
      left join tot tb on tb.producto_id = p.id and tb.k = 'b'
      left join flu f on f.producto_id = p.id
      left join lateral (    -- costo de referencia a la fecha B (regla de inv_costos con B en vez de hoy)
        select coalesce(pm.prom, ul.ult, p.costo_manual) as costo,
               case when pm.prom is not null then 'promedio_90' when ul.ult is not null then 'ultimo'
                    when p.costo_manual is not null then 'manual' end as fuente
          from (select round(sum(m.cantidad * m.costo_crc) / nullif(sum(m.cantidad), 0), 6) as prom
                  from public.inv_movimientos m
                 where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente'
                   and m.fecha > v_b - 90 and m.fecha <= v_b) pm
          left join lateral (select m.costo_crc as ult from public.inv_movimientos m
                              where m.producto_id = p.id and m.tipo = 'compra' and m.estado = 'vigente' and m.fecha <= v_b
                              order by m.fecha desc, m.creado_en desc, m.id desc limit 1) ul on true) c on v_b is not null),
  fil2 as (
    select fil.*,
           case when se_gasto is not null and costo is not null then round(se_gasto * costo, 2) end as colones,
           case when sin_lugar_b or sin_lugar_a then 'sin_lugar'   -- 302: dijeron que no está donde se contaba, y no tiene otro lugar contado
                when v_a is null then 'primer_conteo'
                when habia is null then 'falta_a'
                when quedo is null then 'falta_b'
                when sin_regla > 0 then 'sin_regla'
                when se_gasto < 0 then 'negativo'
                else 'ok' end as motivo
      from fil),
  sin_lugar as (             -- comprado en el período y sin ningún lugar de conteo activo (de eso no hay consumo real)
    select count(distinct p.id) as productos, round(coalesce(sum(m.cantidad * m.costo_crc), 0), 2) as comprado
      from public.inv_movimientos m join public.inv_productos p on p.id = m.producto_id
     where v_a is not null and m.location_id = p_local and p.location_id = p_local
       and m.tipo = 'compra' and m.estado = 'vigente' and coalesce(p.inventariable, true)
       and public._inv_area_admite(p_area, p.area)   -- del área (regla de la 247: barra ← barra · cocina ← cocina, sushi · general → las dos)
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) >= v_a
       and coalesce((m.recibido_en at time zone 'America/Costa_Rica')::date, m.fecha) < v_b
       and not exists (select 1 from public.inv_producto_lugar pl join public.inv_lugares lg on lg.id = pl.lugar_id
                        where pl.producto_id = p.id and pl.activo and lg.baja_en is null))
  select jsonb_build_object(
           'local', p_local, 'area', p_area, 'desde', v_a, 'hasta', v_b,
           'dias', case when v_a is not null and v_b is not null then v_b - v_a end,
           'regla', 'ancla por producto (D-RC-5): con número en todos sus lugares, aprobados, en las dos fechas',
           'debio_gastarse', null,
           'cobertura', jsonb_build_object(
              'productos', (select count(*) from fil2),
              'con_total_desde', (select count(*) from fil2 where habia is not null),
              'con_total_hasta', (select count(*) from fil2 where quedo is not null),
              'con_consumo', (select count(*) from fil2 where se_gasto is not null),
              'negativos', (select count(*) from fil2 where se_gasto < 0),
              'sin_costo', (select count(*) from fil2 where se_gasto >= 0 and costo is null),
              'parcial', (select count(*) from fil2 where se_gasto is null) > 0),
           'se_gasto_crc', (select round(coalesce(sum(colones), 0), 2) from fil2 where se_gasto >= 0 and colones is not null),
           'comprado_sin_lugar', (select jsonb_build_object('productos', s.productos, 'comprado_crc', s.comprado) from sin_lugar s),
           'fechas', coalesce((   -- fechas de conteo del área (para elegir otro período): lugares que sirven de cuántos
              select jsonb_agg(jsonb_build_object('fecha', x.fecha_conteo, 'lugares', x.n, 'sirven', x.ok) order by x.fecha_conteo desc)
                from (select e.fecha_conteo, count(distinct e.lugar_id) as n,
                             count(distinct e.lugar_id) filter (where (   -- 301: el aprobado a medias también sirve
                                    e.aprobado_en is not null or e.origen = 'importado')) as ok
                        from public.inv_conteo_envios e join public.inv_lugares lg on lg.id = e.lugar_id
                       where e.location_id = p_local and lg.area = p_area and e.estado = 'vigente' and e.tipo <> 'prueba'
                         and e.fecha_conteo <= v_hoy
                       group by e.fecha_conteo order by e.fecha_conteo desc limit 26) x), '[]'::jsonb),
           'productos', coalesce((
              select jsonb_agg(jsonb_build_object(
                       'producto_id', f.id, 'nombre', f.nombre, 'unidad', f.unidad,
                       'habia', f.habia, 'entro', f.entro, 'quedo', f.quedo, 'se_gasto', f.se_gasto,
                       'debio', null, 'colones', f.colones, 'costo', f.costo, 'costo_fuente', f.fuente,
                       'negativo', coalesce(f.se_gasto < 0, false), 'motivo', f.motivo,
                       'faltan_desde', coalesce(f.faltan_a, '[]'::jsonb), 'faltan_hasta', coalesce(f.faltan_b, '[]'::jsonb),
                       'lugares_desde', coalesce(f.lugares_a, 0), 'lugares_hasta', coalesce(f.lugares_b, 0),
                       'compras_a_confirmar', f.a_confirmar, 'sin_regla', f.sin_regla,
                       'otras_areas', to_jsonb(coalesce(f.otras_areas, '{}'::text[])))
                     order by abs(f.colones) desc nulls last, f.motivo = 'ok' desc, lower(f.nombre), f.id)
                from fil2 f), '[]'::jsonb))
    into v_res;
  return v_res;
end $$;

commit;
