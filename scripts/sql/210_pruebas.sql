-- 210_pruebas · equivalencia ANTES/DESPUÉS de la 210 + tiempos, con volumen parecido al de prod (datos FICTICIOS).
-- No se corre suelto: lo arma scripts/sql/210_pruebas.py (llena los marcadores ESCENARIO, MIGRACION y ROLLBACK) en UN bloque
-- DO que termina con `raise exception` cuyo texto es el JSON del resultado: el error deshace TODO (staging queda igual).
-- Necesita la 208 (y la 209) y NO la 210. Staging (ref hwiatgic…) o local. Nunca contra PROD (ref yiczgdti…).
--
-- Volumen (prod 30-nov: 1151 FE, 5594 líneas, 54 emisores, 37 reglas, 33 de ellas de UN proveedor de ~2900 líneas):
--   1200 FE · ~5600 líneas · 50 emisores · proveedor A con 580 FE × 5 líneas y 33 reglas · proveedor B con 4 reglas.
-- Escenario (el mismo antes y después; la huella compara movimientos, estados y respuestas, no ids ni horas):
--   e1 sincronizar inicial (inserta ~2400) · e2 sincronizar de nuevo (nada cambia) · e3 resolver regla nueva (producto)
--   e4 resolver: cambia el factor de una regla (regla_nueva) · e5 resolver: una regla pasa a cuenta (fuera)
--   e6 un comprobante rechazado (fuera) · e7 se quita el rechazo (volvio) · e8 resolver «ya_estaba» · e9 regla de B
--   + una línea con el costo 10× (a_confirmar) y notas de crédito. Dos locales (B va a «prueba-210b»).
--   Avisos de precio (inv_avisos_precio): a1 owner todos · a2 owner santa-teresa · a3 owner otro local, umbral 5
--   a4 manager B todos (solo su local) · a5 manager B pide santa-teresa (42501) · a6 manager A todos · a7 manager A pide B.
-- Casos: 01 huella antes = después · 02 respuestas antes = después · 03 hubo de todo (insertados, reemplazados,
--   a_confirmar, revividos, cuenta) · 04 tiempos (meta: resolver < 1 s, sincronizar < 3 s) · 05 la guarda frena una
--   segunda corrida · 06 la vuelta atrás deja el md5 de la 208.
do $bat210$
declare
  v_owner  uuid := '00000000-0000-4000-8210-0000000000f1';
  v_mgr_a  uuid := '00000000-0000-4000-8210-0000000000f2';   -- manager de santa-teresa
  v_mgr_b  uuid := '00000000-0000-4000-8210-0000000000f3';   -- manager del otro local
  v_cuenta text;
  v_res    jsonb := '{}'::jsonb;
  v_antes  jsonb;
  v_despues jsonb;
  v_fallas text[] := '{}';
  v_tmp    text;
  v_esc    jsonb;
begin
  -- avisos sin los uuid (movimiento y producto cambian en cada corrida); el resto del aviso se compara tal cual
  execute $f$create function pg_temp._sin_ids(j jsonb) returns jsonb language sql immutable as $b$
    select (j - 'hoy') || jsonb_build_object('avisos', coalesce((select jsonb_agg(a - 'movimiento_id' - 'producto_id' order by o)
             from jsonb_array_elements(j -> 'avisos') with ordinality t(a, o)), '[]'::jsonb)) $b$$f$;
  -- ── semilla ficticia ──────────────────────────────────────────────────────────────────
  insert into public.locations (id, name, is_active) values ('prueba-210b', 'Local de prueba 210b', false) on conflict (id) do nothing;
  insert into auth.users (id, raw_user_meta_data) values (v_owner, '{"full_name":"Ficticio 210"}'),
    (v_mgr_a, '{"full_name":"Ficticio 210 A"}'), (v_mgr_b, '{"full_name":"Ficticio 210 B"}');
  update public.profiles set role = 'owner', is_active = true where id = v_owner;
  update public.profiles set role = 'manager', is_active = true where id in (v_mgr_a, v_mgr_b);
  insert into public.profile_locations (profile_id, location_id) values (v_mgr_a, 'santa-teresa'), (v_mgr_b, 'prueba-210b');
  select c.id into v_cuenta from public.pl_cuentas c where c.activo order by c.orden limit 1;
  insert into public.inv_productos (location_id, nombre, unidad, area, categoria, cuenta_pl, creado_por, creado_rol)
  select loc, 'Producto ficticio 210-' || case when loc = 'prueba-210b' then 'B' else '' end || lpad(n::text, 2, '0'), 'ud', 'cocina', 'alimentos', v_cuenta, v_owner, 'owner'
    from generate_series(1, 41) n cross join (values ('santa-teresa'), ('prueba-210b')) v(loc);
  -- 1200 FE: n 1..580 = proveedor A; 581..640 = proveedor B; el resto, 48 emisores más
  create temp table _c210 on commit drop as
  select n,
         case when n <= 580 then '3101999001' when n <= 640 then '3101999002' else '31019990' || lpad((3 + n % 48)::text, 2, '0') end as ced,
         case when n % 50 = 0 then 'nota_credito' else 'factura' end as tipo,
         'Z210' || lpad(n::text, 46, '0') as clave,
         timestamptz '2023-08-15 10:00:00-06' + n * interval '1 day' as fecha   -- un día por FE: sin empates de fecha
         -- (inv_avisos_precio y la guarda del factor desempatan por creado_en e id, que en una transacción son now() y azar)
    from generate_series(1, 1200) n;
  insert into public.fe_comprobantes (location_id, clave, tipo, moneda, tipo_cambio, xml_path, xml_sha256, estado_parseo, fuente,
                                      emisor_cedula, emisor_nombre, fecha_emision)
  select case when c.ced = '3101999002' then 'prueba-210b' else 'santa-teresa' end, c.clave, c.tipo, 'CRC', 1, 'prueba-210/' || c.clave || '.xml', md5(c.clave) || md5(c.clave || 'b'), 'ok',
         'prueba-210', c.ced, 'Proveedor ficticio ' || right(c.ced, 2), c.fecha
    from _c210 c;
  -- líneas: A 5 por FE (códigos P00..P59; la 5ª de cada 10ª FE sin código: CABYS + detalle); B 4; el resto 4
  insert into public.fe_lineas (comprobante_id, numero_linea, codigo_comercial, cabys, detalle, cantidad, unidad, unidad_comercial,
                                subtotal, monto_total, impuesto_neto)
  select f.id, k,
         case when c.n <= 580 and k = 5 and c.n % 10 = 0 then null
              when c.n <= 580 then 'P' || lpad(((c.n * 7 + k) % 60)::text, 2, '0')
              when c.n <= 640 then 'B' || lpad(((c.n + k) % 6)::text, 2, '0')
              else 'X' || lpad(((c.n + k) % 9)::text, 2, '0') end,
         '1234567890123',
         case when c.n <= 580 and k = 5 and c.n % 10 = 0 then 'Hielo  en Bolsa' else 'Artículo ficticio ' || k end,
         (1 + (c.n + k) % 4)::numeric, 'Unid', 'Unid',
         -- costo por unidad estable por código (sin saltos de 3×), salvo UNA línea 10× (a_confirmar)
         (1 + (c.n + k) % 4) * (1000 + ((c.n * 7 + k) % 60) * 10 + (c.n % 3))
           * (1 + ((c.n / 40) % 4) * 0.06)   -- el precio sube por tramos (hasta +18 %): hay avisos de precio
           * case when c.n = 577 and k = 1 then 10 else 1 end,
         null,
         (1 + (c.n + k) % 4) * 13
    from _c210 c join public.fe_comprobantes f on f.clave = c.clave
    cross join generate_series(1, case when c.n <= 580 then 5 when c.n % 3 = 0 then 5 else 4 end) k;
  -- 33 reglas de A (P00..P31 + hielo) y 4 de B, como las deja inv_linea_resolver
  insert into public.inv_linea_producto (location_id, proveedor, llave, codigo_comercial, cabys, detalle_norm, unidad, producto_id, factor,
                                         creado_por, creado_rol)
  select case when r.prov = '3101999002' then 'prueba-210b' else 'santa-teresa' end, r.prov, public._inv_llave(r.cod, '1234567890123', r.det, 'unid'), r.cod, '1234567890123', public._inv_norm(r.det),
         'unid', p.id, r.factor, v_owner, 'owner'
    from (select '3101999001' as prov, 'P' || lpad(g::text, 2, '0') as cod, 'Artículo ficticio 1' as det, g + 1 as prod,
                 case when g % 5 = 0 then 12 else 1 end::numeric as factor
            from generate_series(0, 31) g
          union all select '3101999001', null, 'Hielo  en Bolsa', 33, 1
          union all select '3101999002', 'B' || lpad(g::text, 2, '0'), 'x', 34 + g, 1 from generate_series(0, 3) g) r
    join public.inv_productos p on p.location_id = case when r.prov = '3101999002' then 'prueba-210b' else 'santa-teresa' end
                               and p.nombre = 'Producto ficticio 210-' || case when r.prov = '3101999002' then 'B' else '' end
                                              || lpad(r.prod::text, 2, '0');
  -- como prod el 30-nov: fe_comprobantes y fe_lineas con autoanalyze; inv_linea_producto SIN estadísticas (37 filas: no
  -- llega al umbral del autovacuum), que es lo que lleva al plan reglas × líneas
  analyze public.fe_comprobantes; analyze public.fe_lineas;
  perform set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  v_res := v_res || jsonb_build_object('semilla', jsonb_build_object(
    'fe', (select count(*) from public.fe_comprobantes where fuente = 'prueba-210'),
    'lineas', (select count(*) from public.fe_lineas l join public.fe_comprobantes c on c.id = l.comprobante_id where c.fuente = 'prueba-210'),
    'emisores', (select count(distinct emisor_cedula) from public.fe_comprobantes where fuente = 'prueba-210'),
    'reglas', (select count(*) from public.inv_linea_producto where creado_por = v_owner)));

  -- ── ANTES (cuerpo vivo = 208): se corre y se deshace ──────────────────────────────────
  begin
@@ESCENARIO@@
    v_antes := v_esc;
    raise exception using errcode = 'P0210', message = 'deshacer';
  exception when sqlstate 'P0210' then null;
  end;

  -- ── la 210 ────────────────────────────────────────────────────────────────────────────
  execute @@MIGRACION@@;

  -- 05: la guarda frena una segunda corrida
  begin
    execute @@MIGRACION@@;
    v_fallas := v_fallas || '05 la 210 corrió dos veces'::text;
  exception when others then
    if sqlerrm not like '210: %md5 distinto%' then v_fallas := v_fallas || ('05 otro error: ' || sqlerrm)::text; end if;
  end;

  -- ── DESPUÉS ─────────────────────────────────────────────────────────────────────────────
  begin
@@ESCENARIO@@
    v_despues := v_esc;
    raise exception using errcode = 'P0210', message = 'deshacer';
  exception when sqlstate 'P0210' then null;
  end;

  -- 01–04
  if v_antes ->> 'huella' is distinct from v_despues ->> 'huella' then v_fallas := v_fallas || '01 huella distinta'::text; end if;
  if v_antes -> 'resp' is distinct from v_despues -> 'resp' then
    v_fallas := v_fallas || ('02 respuestas distintas en: ' || (select string_agg(k, ', ' order by k) from jsonb_object_keys(v_despues -> 'resp') k
                                where v_antes -> 'resp' -> k is distinct from v_despues -> 'resp' -> k))::text;
  end if;
  if not ((v_despues #>> '{resp,e1,insertados}')::int > 1500 and (v_despues #>> '{resp,e4,reemplazados}')::int > 0
          and (v_despues #>> '{resp,e1,a_confirmar}')::int > 0 and (v_despues #>> '{resp,e7,revividos}')::int > 0
          and v_despues #>> '{resp,e5,resultado}' = 'cuenta' and v_despues #>> '{resp,e8,resultado}' = 'ya_estaba'
          -- avisos: hay en los dos locales; el manager de cada uno ve solo el suyo y el otro le da 42501
          and jsonb_array_length(v_despues #> '{resp,a1,avisos}') > 0
          and (select bool_and(a ->> 'location_id' = 'prueba-210b') from jsonb_array_elements(v_despues #> '{resp,a4,avisos}') a)
          and jsonb_array_length(v_despues #> '{resp,a4,avisos}') > 0
          and (select bool_and(a ->> 'location_id' = 'santa-teresa') from jsonb_array_elements(v_despues #> '{resp,a6,avisos}') a)
          and v_despues #>> '{resp,a5}' = '42501' and v_despues #>> '{resp,a7}' = '42501') then
    v_fallas := v_fallas || '03 el escenario no cubrió todos los caminos'::text;
  end if;
  if (v_despues #>> '{ms,e3}')::numeric >= 1000 or (v_despues #>> '{ms,e2}')::numeric >= 3000
     or (v_despues #>> '{ms,a1}')::numeric >= 1000
     or (v_despues #>> '{ms,e1}')::numeric >= 3000 then
    v_fallas := v_fallas || '04 tiempos fuera de la meta'::text;
  end if;

  -- 06: vuelta atrás
  execute @@ROLLBACK@@;
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_tmp from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'inv_compras_sincronizar';
  if v_tmp is distinct from '6ca4ff661d71ce34ab0521a180b20783' then v_fallas := v_fallas || '06 la vuelta atrás no deja la 208'::text; end if;
  select md5(regexp_replace(p.prosrc, '\s', '', 'g')) into v_tmp from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname = 'inv_avisos_precio';
  if v_tmp is distinct from '1d804c8448c4d97e3bb69ee4118e5db1' then v_fallas := v_fallas || '06 la vuelta atrás no deja avisos de la 208'::text; end if;

  raise exception '%', jsonb_build_object('ok', cardinality(v_fallas) = 0, 'fallas', to_jsonb(v_fallas), 'semilla', v_res -> 'semilla',
    'ms_antes', v_antes -> 'ms', 'ms_despues', v_despues -> 'ms', 'resp_despues', v_despues -> 'resp', 'resp_antes', v_antes -> 'resp',
    'huella', v_despues ->> 'huella', 'movimientos', v_despues -> 'movs')::text;
end
$bat210$;
