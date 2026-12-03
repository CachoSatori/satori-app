-- 221_pruebas · DESCUENTO_SIN_RESPALDO con el descuento del PoS (pos_ndf_tickets.descuento_crc) como fuente: una
-- excepción por factura con descuento sin respaldo, monto exacto del PoS, reparto por clasificación, «descuento a la
-- cuenta» y la regla del cambio de lista fuera. Arma datos ficticios, saca una FOTO ANTES (con la 184), aplica la 221
-- dentro de la transacción, saca la foto DESPUÉS, corre el rollback y saca otra. Termina en ROLLBACK: no deja nada.
-- Se corre con scripts/sql/221_pruebas.py (--local). Necesita la 184 y NO la 221.
--
-- MARCADORES que llena el runner: «-- @@221@@» → cuerpo de supabase/migrations/221_… sin begin/commit (con --mutar, con
-- el arreglo roto a propósito); «-- @@221R@@» → cuerpo de scripts/sql/221_rollback.sql sin begin/commit.
--
-- Todo ficticio, con fechas FIJAS (octubre 2026, hora de Costa Rica). Locales prueba221a y prueba221b. Precios habituales:
-- A ₡1000, B ₡2000, C ₡500, D ₡3000, E ₡1500 (facturas normales sin descuento: 3 por día del 6 al 25-oct, 6 el 26-oct,
-- 2 el 27-oct y 3 el 31-oct, en los dos locales). Tipos de prueba221a: «Ficticio 10» y «Ficticio 20». Marcadores de
-- prueba221a: MKT (sin %) y MK15 (15 %). Facturas (d = descuento_crc del PoS):
--   F1  27-oct 20:00 · 5 líneas al 10 % (A 900, B 1800, C 450, D 2700, E 1350), d 800 → a la cuenta, Ficticio 10 ₡800.
--       Con la 184 salía con 2 líneas (D, E): ese día G1–G3 venden A, B y C al 10 % y el «cambio de lista» las tapaba.
--   G1–G3 27-oct 20:00 · A 900, B 1800, C 450, d 350 c/u → con la 184 NO salían; ahora 3 × Ficticio 10 ₡350
--   F2  26-oct 20:00 · A 800 (20 %), B 2000, D 2100 (30 %), d 1100 → no pareja; reparto F20 ₡200 + sin clasificar ₡900
--   F3  26-oct 20:00 · A 900, B 1800, Z 500 (artículo sin historia), d 400 → estimado ₡300, reparto F10 ₡400 (escala al PoS)
--   F4  26-oct 20:00 · A 500 + MKT, d 500                → respaldada (marcador sin %)
--   F5  26-oct 20:00 · A 850, B 1700 + MK15, d 450 (15 %) → respaldada (marcador con % que coincide)
--   F6  26-oct 20:00 · A 700, B 1400 + MK15, d 900 (30 %) → sale (no coincide), pareja al 30 %, sin clasificar ₡900
--   F7  26-oct 20:00 · A 900, d 100, con CUPÓN            → respaldada
--   F8  26-oct 20:00 · C 0 (100 % en la línea), d 500     → sale, pareja, sin clasificar ₡500
--   F9  26-oct 20:00 · A 900, d 0 (precio bajado sin descuento registrado) → no sale (con la 184 salía)
--   F10 26-oct 20:00 · ANULADA (X), A 900, d 100          → no sale
--   F11 31-oct 23:30 CR (= 1-nov 05:30 UTC) · A 900, d 100 → octubre, tarde, Ficticio 10 ₡100
--   F12 26-oct 12:00 (mañana) · A 900 + A en cortesía (₡0), d 100 → mañana, Ficticio 10 ₡100 (la cortesía no es línea)
--   F13 26-oct 20:00 · Z 450, d 50 (sin líneas estimables) → sale entero a la clasificación de la factura: Ficticio 10 ₡50
--   H1  prueba221b 26-oct 20:00 · A 800, d 200            → (b) sin clasificar ₡200
-- Reporte de prueba221a, 1 al 31-oct (después):
--   2026-10 · sin clasificar · tarde  · 3 facturas · ₡2300   (F2 900, F6 900, F8 500)
--   2026-10 · Ficticio 10    · mañana · 1 factura  · ₡100    (F12)
--   2026-10 · Ficticio 10    · tarde  · 7 facturas · ₡2400   (F1 800, G1–G3 1050, F3 400, F11 100, F13 50)
--   2026-10 · Ficticio 20    · tarde  · 1 factura  · ₡200    (F2)                Total ₡5000 = Σ d sin respaldo
-- Local prueba221c (fuera de la foto; solo casos 17 y 18): club_config.lc_excepciones_desde = 27-oct y marcador MK15.
--   K1  27-oct 20:00 · A 820, B 1640 + MK15, d 540 (18 %)   → sale: 3 puntos del 15 (fuera de ±1,5)
--   K2  27-oct 20:00 · A 836, B 1672 + MK15, d 492 (16,4 %) → respaldada: 1,4 puntos del 15 (dentro de ±1,5)
--   K3  26-oct 23:30 CR (= 27-oct 05:30 UTC) · A 900, d 100 → no sale: antes del corte en hora CR
--   K4  27-oct 00:30 CR · A 900, d 100                      → sale: el día del corte
--   K5  20-oct 20:00 · A 900, d 100                         → no sale: antes del corte
--   K6  27-oct 20:00 · A 900, B 1800 + PAX 1000 (línea de pax con monto), d 300 → % = 300 / (2700 + 300) = 10 %:
--       Ficticio 10 (tipo de prueba221c). Con el pax en el neto sería 7,5 % y saldría sin clasificar.
begin;
set local timezone = 'UTC';   -- como Supabase: un mes calculado sin la hora de CR se ve acá
create temp table _r221 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _f221 (etapa text, loc text, fila jsonb) on commit drop;    -- excepciones (todas, 1 al 31-oct)
create temp table _d221 (etapa text, loc text, fila jsonb) on commit drop;    -- reporte de descuentos
create temp table _a221 (etapa text, loc text, valor text) on commit drop;    -- contador del Inicio / permisos
create temp table _p221 (etapa text, fn text, md5 text, secdef boolean, cfg text, vol "char", acl text, dueno oid) on commit drop;

create temp table _c221 on commit drop as
select (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1) as owner_id,
       '00000000-0000-4000-8221-0000000000c1'::uuid as cajero_id,
       '00000000-0000-4000-8221-0000000000a1'::uuid as manager_a,
       date '2026-10-01' as desde, date '2026-10-31' as hasta;

-- ── Datos ficticios ───────────────────────────────────────────────────────────────────────────────────────────────
insert into public.locations (id, name) values ('prueba221a', 'Local Ficticio A'), ('prueba221b', 'Local Ficticio B'),
  ('prueba221c', 'Local Ficticio C')
on conflict (id) do nothing;
insert into public.club_config (location_id, nombre, club_activo) values
  ('prueba221a', 'Local Ficticio A', true), ('prueba221b', 'Local Ficticio B', true);
insert into public.club_config (location_id, nombre, club_activo, lc_excepciones_desde) values
  ('prueba221c', 'Local Ficticio C', true, date '2026-10-27');
insert into public.club_descuentos_tipo (location_id, nombre, pct) values
  ('prueba221a', 'Ficticio 10', 10), ('prueba221a', 'Ficticio 20', 20), ('prueba221c', 'Ficticio 10', 10);
insert into public.club_marcadores_descuento (location_id, codigo_producto, nombre, pct_esperado) values
  ('prueba221a', 'MKT221', 'Marcador ficticio total', null), ('prueba221a', 'MK15221', 'Marcador ficticio 15', 15),
  ('prueba221c', 'MK15221', 'Marcador ficticio 15', 15);

insert into auth.users (id, raw_user_meta_data) values
  ((select cajero_id from _c221), '{"full_name":"Cajero Ficticio"}'), ((select manager_a from _c221), '{"full_name":"Manager Ficticio"}');
select set_config('request.jwt.claims', json_build_object('sub', (select owner_id from _c221), 'role', 'authenticated')::text, true);
update public.profiles set role = 'cajero', is_active = true where id = (select cajero_id from _c221);
update public.profiles set role = 'manager', is_active = true where id = (select manager_a from _c221);
select set_config('request.jwt.claims', '', true);
insert into public.profile_locations (profile_id, location_id, principal) values ((select manager_a from _c221), 'prueba221a', true);

-- facturas: (clave, local, fecha y hora CR, estado, descuento del PoS)
create temp table _t221 (k text, loc text, f timestamp, est text, d numeric, id uuid default gen_random_uuid(), nf text) on commit drop;
insert into _t221 (k, loc, f, est, d)
select 'N', l, d + time '20:00', 'C', 0
  from unnest(array['prueba221a', 'prueba221b']) l,
       (select g::date d, i from generate_series(date '2026-10-06', date '2026-10-25', interval '1 day') g, generate_series(1, 3) i
        union all select date '2026-10-26', i from generate_series(1, 6) i
        union all select date '2026-10-27', i from generate_series(1, 2) i
        union all select date '2026-10-31', i from generate_series(1, 3) i) z;
insert into _t221 (k, loc, f, est, d) values
  ('F1',  'prueba221a', timestamp '2026-10-27 20:00', 'C', 800),
  ('G1',  'prueba221a', timestamp '2026-10-27 20:00', 'C', 350),
  ('G2',  'prueba221a', timestamp '2026-10-27 20:00', 'C', 350),
  ('G3',  'prueba221a', timestamp '2026-10-27 20:00', 'C', 350),
  ('F2',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 1100),
  ('F3',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 400),
  ('F4',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 500),
  ('F5',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 450),
  ('F6',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 900),
  ('F7',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 100),
  ('F8',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 500),
  ('F9',  'prueba221a', timestamp '2026-10-26 20:00', 'C', 0),
  ('F10', 'prueba221a', timestamp '2026-10-26 20:00', 'X', 100),
  ('F11', 'prueba221a', timestamp '2026-10-31 23:30', 'C', 100),
  ('F12', 'prueba221a', timestamp '2026-10-26 12:00', 'C', 100),
  ('F13', 'prueba221a', timestamp '2026-10-26 20:00', 'C', 50),
  ('H1',  'prueba221b', timestamp '2026-10-26 20:00', 'C', 200),
  ('K1',  'prueba221c', timestamp '2026-10-27 20:00', 'C', 540),
  ('K2',  'prueba221c', timestamp '2026-10-27 20:00', 'C', 492),
  ('K3',  'prueba221c', timestamp '2026-10-26 23:30', 'C', 100),
  ('K4',  'prueba221c', timestamp '2026-10-27 00:30', 'C', 100),
  ('K5',  'prueba221c', timestamp '2026-10-20 20:00', 'C', 100),
  ('K6',  'prueba221c', timestamp '2026-10-27 20:00', 'C', 300);
update _t221 set nf = '221' || lpad((row_number)::text, 5, '0')
  from (select id as i2, row_number() over (order by loc, f, k) from _t221) z where z.i2 = _t221.id;
-- líneas: (clave, artículo, precio unitario, cantidad, cortesía)
create temp table _l221 (k text, cod text, u numeric, q numeric, cort boolean default false, pax boolean default false) on commit drop;
insert into _l221 (k, cod, u, q) values
  ('N', 'A221', 1000, 1), ('N', 'B221', 2000, 1), ('N', 'C221', 500, 1), ('N', 'D221', 3000, 1), ('N', 'E221', 1500, 1),
  ('F1', 'A221', 900, 1), ('F1', 'B221', 1800, 1), ('F1', 'C221', 450, 1), ('F1', 'D221', 2700, 1), ('F1', 'E221', 1350, 1),
  ('G1', 'A221', 900, 1), ('G1', 'B221', 1800, 1), ('G1', 'C221', 450, 1),
  ('G2', 'A221', 900, 1), ('G2', 'B221', 1800, 1), ('G2', 'C221', 450, 1),
  ('G3', 'A221', 900, 1), ('G3', 'B221', 1800, 1), ('G3', 'C221', 450, 1),
  ('F2', 'A221', 800, 1), ('F2', 'B221', 2000, 1), ('F2', 'D221', 2100, 1),
  ('F3', 'A221', 900, 1), ('F3', 'B221', 1800, 1), ('F3', 'Z221', 500, 1),
  ('F4', 'A221', 500, 1), ('F4', 'MKT221', 0, 1),
  ('F5', 'A221', 850, 1), ('F5', 'B221', 1700, 1), ('F5', 'MK15221', 0, 1),
  ('F6', 'A221', 700, 1), ('F6', 'B221', 1400, 1), ('F6', 'MK15221', 0, 1),
  ('F7', 'A221', 900, 1),
  ('F8', 'C221', 0, 1),
  ('F9', 'A221', 900, 1),
  ('F10', 'A221', 900, 1),
  ('F11', 'A221', 900, 1),
  ('F12', 'A221', 900, 1),
  ('F13', 'Z221', 450, 1),
  ('H1', 'A221', 800, 1),
  ('K1', 'A221', 820, 1), ('K1', 'B221', 1640, 1), ('K1', 'MK15221', 0, 1),
  ('K2', 'A221', 836, 1), ('K2', 'B221', 1672, 1), ('K2', 'MK15221', 0, 1),
  ('K3', 'A221', 900, 1), ('K4', 'A221', 900, 1), ('K5', 'A221', 900, 1),
  ('K6', 'A221', 900, 1), ('K6', 'B221', 1800, 1);
insert into _l221 (k, cod, u, q, pax) values ('K6', 'PAX221', 1000, 1, true);   -- línea de pax con monto
insert into _l221 (k, cod, u, q, cort) values ('F12', 'A221', 0, 1, true);   -- cortesía de un artículo con precio habitual

insert into public.pos_ndf_tickets (id, local, numero_factura, fecha_registra, fecha_cierra, estado, canal, registrado_por,
                                    con_servicio, pax, pax_alerta, total_crc, descuento_crc)
select t.id, t.loc, t.nf, t.f at time zone 'America/Costa_Rica', t.f at time zone 'America/Costa_Rica', t.est, 'salon',
       'salonero', true, 1, 'ok', (select sum(l.u * l.q) from _l221 l where l.k = t.k), t.d
  from _t221 t;
insert into public.pos_ndf_ticket_lines (ticket_id, codigo_producto, nombre, cantidad, precio, monto, familia, es_cortesia, es_pax)
select t.id, l.cod, 'Plato ficticio', l.q, null, l.u * l.q, 2, l.cort, l.pax from _t221 t join _l221 l on l.k = t.k;

-- cupón de F7 (referente ficticio)
insert into public.club_miembros (id, location_id, tipo, nombre) values
  ('00000000-0000-4000-8221-0000000000b1', 'prueba221a', 'referente', 'Referente Ficticio');
insert into public.club_cupones (id, location_id, referente_id, estado, vence_en, usado_en, factura_pos, personas)
select '00000000-0000-4000-8221-0000000000c7', 'prueba221a', '00000000-0000-4000-8221-0000000000b1', 'usado',
       timestamptz '2026-11-30 12:00-06', timestamptz '2026-10-26 20:00-06', nf, 6 from _t221 where k = 'F7';
insert into public.club_movimientos (location_id, miembro_id, tipo, personas, creditos, personas_por_credito, valor_credito_crc,
                                     factura_pos, cupon_id, fecha_visita, registrado_en, origen, nota)
select 'prueba221a', '00000000-0000-4000-8221-0000000000b1', 'tarjeta', 6, null, 6, 18000, nf,
       '00000000-0000-4000-8221-0000000000c7', '2026-10-26 20:00-06', '2026-10-26 20:00-06', 'app', 'prueba 221'
  from _t221 where k = 'F7';

-- ── La foto ──────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.como(p_id uuid) returns void language sql as $f$
  select set_config('request.jwt.claims', case when p_id is null then '' else
         json_build_object('sub', p_id, 'role', 'authenticated')::text end, true) $f$;
create function pg_temp.rep(p_loc text) returns text language plpgsql as $f$
begin
  return (select coalesce(sum(r.facturas), 0) || ' fact. / ' || coalesce(sum(r.descuento_crc), 0)
            from public.club_reporte_descuentos((select desde from _c221), (select hasta from _c221), p_loc) r);
exception when others then return 'ERR:' || sqlstate;
end $f$;

create function pg_temp.foto(p_etapa text) returns void language plpgsql as $f$
declare v_c _c221%rowtype; v_l text;
begin
  select * into v_c from _c221;
  insert into _p221
  select p_etapa, p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)), p.prosecdef, array_to_string(p.proconfig, ';'),
         p.provolatile, p.proacl::text, p.proowner
    from pg_proc p
   where p.oid in ('public.club_excepciones__nucleo(date,date,text,text)'::regprocedure,
                   'public.club_excepciones(date,date,text,text)'::regprocedure,
                   'public.club_excepciones_abiertas(integer,text)'::regprocedure,
                   'public.club_reporte_descuentos(date,date,text)'::regprocedure,
                   'public.club_reporte_descuentos__nucleo(date,date,text)'::regprocedure);
  for v_l in select unnest(array['prueba221a', 'prueba221b']) loop
    perform pg_temp.como(v_c.owner_id);
    insert into _f221 select p_etapa, v_l, to_jsonb(e) from public.club_excepciones(v_c.desde, v_c.hasta, v_l) e;
    insert into _d221 select p_etapa, v_l, to_jsonb(r) from public.club_reporte_descuentos(v_c.desde, v_c.hasta, v_l) r;
    insert into _a221 values (p_etapa, v_l, 'abiertas=' || public.club_excepciones_abiertas(null, v_l)::text);
    perform pg_temp.como(v_c.cajero_id);
    insert into _a221 values (p_etapa, v_l, 'cajero=' || pg_temp.rep(v_l));
    perform pg_temp.como(v_c.manager_a);
    insert into _a221 values (p_etapa, v_l, 'manager_a=' || pg_temp.rep(v_l));
  end loop;
  perform pg_temp.como(null);
end $f$;

-- detalle de la excepción DESCUENTO_SIN_RESPALDO de una factura en una etapa (null si no sale)
create function pg_temp.exc(p_etapa text, p_k text) returns jsonb language sql as $f$
  select f.fila->'detalle' || jsonb_build_object('_certeza', f.fila->>'certeza', '_ref', f.fila->>'ref')
    from _f221 f join _t221 t on t.nf = f.fila->>'factura' and t.loc = f.loc
   where f.etapa = p_etapa and t.k = p_k and f.fila->>'tipo' = 'DESCUENTO_SIN_RESPALDO' $f$;
create function pg_temp.dsr(p_etapa text, p_loc text) returns text language sql as $f$
  select string_agg(t.k, ',' order by t.k) from _f221 f join _t221 t on t.nf = f.fila->>'factura' and t.loc = f.loc
   where f.etapa = p_etapa and f.loc = p_loc and f.fila->>'tipo' = 'DESCUENTO_SIN_RESPALDO' $f$;
create function pg_temp.reparto(p_etapa text, p_k text) returns jsonb language sql as $f$
  select jsonb_object_agg(coalesce(x->>'clasificacion', 'sc'), (x->>'descuento_crc')::numeric)
    from jsonb_array_elements(pg_temp.exc(p_etapa, p_k)->'reparto') x $f$;

-- ── ANTES ─────────────────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.foto('antes');

-- 00. el escenario pasa por lo que cambia: con la 184, F1 sale con 2 de sus 5 líneas, G1–G3 y F13 no salen y F9 (d = 0) sí
insert into _r221 (caso, ok, detalle)
select '00 escenario (184): F1 con 2 líneas (D, E); G1–G3, F8 y F13 no salen; F9 (sin descuento del PoS) sale',
       jsonb_array_length(pg_temp.exc('antes', 'F1')->'lineas_sin_respaldo') = 2
       and pg_temp.exc('antes', 'G1') is null and pg_temp.exc('antes', 'G2') is null and pg_temp.exc('antes', 'G3') is null
       and pg_temp.exc('antes', 'F8') is null and pg_temp.exc('antes', 'F13') is null and pg_temp.exc('antes', 'F9') is not null,
       pg_temp.dsr('antes', 'prueba221a') || ' | F1=' || coalesce(pg_temp.exc('antes', 'F1')::text, '—');

-- ── La 221 ────────────────────────────────────────────────────────────────────────────────────────────────────────
-- @@221@@   (aquí va el cuerpo de supabase/migrations/221_… sin begin/commit)

select pg_temp.foto('despues');
-- prueba221c (fuera de la foto: no entra en 14 ni en 16), con el owner
select pg_temp.como((select owner_id from _c221));
insert into _f221 select 'c', 'prueba221c', to_jsonb(e)
  from public.club_excepciones((select desde from _c221), (select hasta from _c221), 'prueba221c') e;
select pg_temp.como(null);

-- 01. funciones: md5 nuevos; envoltorios y contador sin tocar; mismos permisos, dueño y atributos
insert into _r221 (caso, ok, detalle)
select '01 núcleos con md5 de la 221; envoltorios y abiertas idénticos; SECURITY DEFINER, search_path, volatilidad, ACL y dueño iguales',
       (select md5 from _p221 where etapa = 'despues' and fn like 'club_excepciones__nucleo%') = 'd0ba453f07456802acfb77ab77f1d806'
       and (select md5 from _p221 where etapa = 'despues' and fn like 'club_reporte_descuentos__nucleo%') = '6e7a0f244c9d6d7ea6aed4247073c540'
       and not exists (select fn, secdef, cfg, vol, acl, dueno from _p221 where etapa = 'antes'
                       except select fn, secdef, cfg, vol, acl, dueno from _p221 where etapa = 'despues')
       and not exists (select fn, md5 from _p221 where etapa = 'antes' and fn not like '%\_\_nucleo%'
                       except select fn, md5 from _p221 where etapa = 'despues'),
       (select string_agg(fn || '=' || left(md5, 8), ' ') from _p221 where etapa = 'despues');

-- 02. qué facturas salen: todas las que tienen descuento del PoS sin respaldo, y solo esas
insert into _r221 (caso, ok, detalle)
select '02 salen F1,F11,F12,F13,F2,F3,F6,F8,G1,G2,G3 (no F4/F5/F7 respaldadas, ni F9 sin descuento, ni F10 anulada)',
       pg_temp.dsr('despues', 'prueba221a') = 'F1,F11,F12,F13,F2,F3,F6,F8,G1,G2,G3',
       pg_temp.dsr('despues', 'prueba221a');

-- 03. F1 (5 líneas al 10 %): monto del PoS, a la cuenta, las 5 líneas, Ficticio 10 entero; exacta; misma ref
insert into _r221 (caso, ok, detalle)
select '03 F1: ₡800 del PoS, a la cuenta, 5 líneas, Ficticio 10, reparto {F10: 800}, certeza exacta, ref desc:<factura>',
       (pg_temp.exc('despues', 'F1')->>'descuento_crc')::numeric = 800
       and (pg_temp.exc('despues', 'F1')->>'descuento_a_la_cuenta')::boolean
       and jsonb_array_length(pg_temp.exc('despues', 'F1')->'lineas_sin_respaldo') = 5
       and pg_temp.exc('despues', 'F1')->>'clasificacion' = 'Ficticio 10'
       and pg_temp.reparto('despues', 'F1') = '{"Ficticio 10": 800}'::jsonb
       and pg_temp.exc('despues', 'F1')->>'_certeza' = 'exacta'
       and pg_temp.exc('despues', 'F1')->>'_ref' = pg_temp.exc('antes', 'F1')->>'_ref'
       and pg_temp.exc('despues', 'F1')->>'descuento_fuente' = 'pos'
       and (pg_temp.exc('despues', 'F1')->>'descuento_pct')::numeric = 10,
       pg_temp.exc('despues', 'F1')::text;

-- 04. G1–G3: ahora salen, cada una ₡350 a la cuenta (el «cambio de lista» ya no las tapa)
insert into _r221 (caso, ok, detalle)
select '04 G1–G3: salen, ₡350 c/u, a la cuenta, Ficticio 10',
       (select bool_and((pg_temp.exc('despues', g)->>'descuento_crc')::numeric = 350
                        and (pg_temp.exc('despues', g)->>'descuento_a_la_cuenta')::boolean
                        and pg_temp.reparto('despues', g) = '{"Ficticio 10": 350}'::jsonb)
          from unnest(array['G1', 'G2', 'G3']) g),
       pg_temp.exc('despues', 'G1')::text;

-- 05. F2 (no pareja): reparto por línea, cada parte en su clasificación; la factura sin clasificar (18,3 %)
insert into _r221 (caso, ok, detalle)
select '05 F2: no pareja; reparto F20 ₡200 + sin clasificar ₡900; factura 18,3 % sin clasificar; ejemplo D221 al 30 %',
       not (pg_temp.exc('despues', 'F2')->>'descuento_a_la_cuenta')::boolean
       and pg_temp.reparto('despues', 'F2') = '{"Ficticio 20": 200, "sc": 900}'::jsonb
       and pg_temp.exc('despues', 'F2')->>'clasificacion' is null
       and (pg_temp.exc('despues', 'F2')->>'descuento_pct')::numeric = 18.3
       and pg_temp.exc('despues', 'F2')->>'articulo' = 'D221' and (pg_temp.exc('despues', 'F2')->>'linea_pct')::numeric = 30,
       pg_temp.exc('despues', 'F2')::text;

-- 06. F3: el monto es el del PoS (₡400) aunque lo estimado por línea sea ₡300 (Z sin historia); reparto escala al PoS
insert into _r221 (caso, ok, detalle)
select '06 F3: descuento_crc ₡400 (PoS), descuento_crc_lineas ₡300 (estimado), reparto {F10: 400}, no pareja',
       (pg_temp.exc('despues', 'F3')->>'descuento_crc')::numeric = 400
       and (pg_temp.exc('despues', 'F3')->>'descuento_crc_lineas')::numeric = 300
       and pg_temp.reparto('despues', 'F3') = '{"Ficticio 10": 400}'::jsonb
       and not (pg_temp.exc('despues', 'F3')->>'descuento_a_la_cuenta')::boolean,
       pg_temp.exc('despues', 'F3')::text;

-- 07. respaldos: marcador sin %, marcador con % que coincide y cupón no salen; marcador con % que NO coincide sí
insert into _r221 (caso, ok, detalle)
select '07 respaldos: F4 (MKT), F5 (MK15 al 15 %), F7 (cupón) no salen; F6 (MK15 al 30 %) sale con marcador_pct [15]',
       pg_temp.exc('despues', 'F4') is null and pg_temp.exc('despues', 'F5') is null and pg_temp.exc('despues', 'F7') is null
       and pg_temp.exc('despues', 'F6')->'marcador_pct' = '[15]'::jsonb
       and (pg_temp.exc('despues', 'F6')->>'descuento_crc')::numeric = 900
       and pg_temp.reparto('despues', 'F6') = '{"sc": 900}'::jsonb,
       coalesce(pg_temp.exc('despues', 'F6')::text, '—');

-- 08. F8: línea al 100 % (monto 0): sale, una línea a precio 0, pareja; F12: la cortesía no es línea
insert into _r221 (caso, ok, detalle)
select '08 F8: 100 % en la línea → 1 línea a ₡0, pareja, ₡500 sin clasificar; F12: 1 línea (sin la cortesía), Ficticio 10',
       (pg_temp.exc('despues', 'F8')->'lineas_sin_respaldo'->0->>'precio')::numeric = 0
       and jsonb_array_length(pg_temp.exc('despues', 'F8')->'lineas_sin_respaldo') = 1
       and (pg_temp.exc('despues', 'F8')->>'descuento_a_la_cuenta')::boolean
       and pg_temp.reparto('despues', 'F8') = '{"sc": 500}'::jsonb
       and jsonb_array_length(pg_temp.exc('despues', 'F12')->'lineas_sin_respaldo') = 1
       and pg_temp.reparto('despues', 'F12') = '{"Ficticio 10": 100}'::jsonb,
       pg_temp.exc('despues', 'F8')::text || ' | ' || coalesce(pg_temp.exc('despues', 'F12')::text, '—');

-- 09. F13: sin líneas estimables (artículo sin historia): sale igual, entero a la clasificación de la factura
insert into _r221 (caso, ok, detalle)
select '09 F13: sin líneas estimables → sale, lineas [], reparto {F10: 50}, no a la cuenta',
       jsonb_array_length(pg_temp.exc('despues', 'F13')->'lineas_sin_respaldo') = 0
       and pg_temp.reparto('despues', 'F13') = '{"Ficticio 10": 50}'::jsonb
       and not (pg_temp.exc('despues', 'F13')->>'descuento_a_la_cuenta')::boolean
       and pg_temp.exc('despues', 'F13')->>'articulo' is null,
       coalesce(pg_temp.exc('despues', 'F13')::text, '—');

-- 10. el reporte de prueba221a: exactamente las 4 filas esperadas (mes y turno en hora CR)
insert into _r221 (caso, ok, detalle)
select '10 reporte prueba221a: sc tarde 3/₡2300 · F10 mañana 1/₡100 · F10 tarde 7/₡2400 · F20 tarde 1/₡200 (total ₡5000)',
       (select jsonb_agg(jsonb_build_array(fila->>'mes', fila->>'tipo', fila->>'turno', (fila->>'facturas')::int,
                                           (fila->>'descuento_crc')::numeric) order by fila->>'tipo', fila->>'turno')
          from _d221 where etapa = 'despues' and loc = 'prueba221a')
       = '[["2026-10","Ficticio 10","mañana",1,100],["2026-10","Ficticio 10","tarde",7,2400],
           ["2026-10","Ficticio 20","tarde",1,200],["2026-10","sin clasificar","tarde",3,2300]]'::jsonb,
       (select string_agg(fila::text, ' ') from _d221 where etapa = 'despues' and loc = 'prueba221a');

-- 11. cuadre: Σ reporte = Σ descuento_crc de la lista = Σ descuento_crc de las facturas C sin respaldo (tablas)
insert into _r221 (caso, ok, detalle)
select '11 Σ reporte = Σ descuento_crc de la lista = Σ del PoS de las facturas sin respaldo (por local)',
       bool_and(r.s = e.s and e.s = p.s), string_agg(r.loc || ' ' || r.s || '=' || e.s || '=' || p.s, ' · ')
  from (select loc, sum((fila->>'descuento_crc')::numeric) s from _d221 where etapa = 'despues' group by loc) r
  join (select loc, sum((fila->'detalle'->>'descuento_crc')::numeric) s from _f221
         where etapa = 'despues' and fila->>'tipo' = 'DESCUENTO_SIN_RESPALDO' group by loc) e using (loc)
  join (select loc, sum(d) s from _t221 where est = 'C' and d > 0 and k not in ('F4', 'F5', 'F7') group by loc) p using (loc);

-- 12. multi-local: prueba221b solo ve su factura (sin clasificar ₡200); prueba221a no la ve
insert into _r221 (caso, ok, detalle)
select '12 multi-local: prueba221b = 1 fila sin clasificar 1/₡200; H1 no aparece en prueba221a',
       (select jsonb_agg(jsonb_build_array(fila->>'tipo', (fila->>'facturas')::int, (fila->>'descuento_crc')::numeric))
          from _d221 where etapa = 'despues' and loc = 'prueba221b') = '[["sin clasificar",1,200]]'::jsonb
       and pg_temp.dsr('despues', 'prueba221b') = 'H1',
       (select string_agg(fila::text, ' ') from _d221 where etapa = 'despues' and loc = 'prueba221b');

-- 13. hora CR: F11 (31-oct 23:30 CR = 1-nov UTC) cae en 2026-10, turno tarde; nada en 2026-11
insert into _r221 (caso, ok, detalle)
select '13 hora CR: F11 en 2026-10 (tarde); ninguna fila del reporte fuera de 2026-10',
       not exists (select 1 from _d221 where etapa = 'despues' and fila->>'mes' <> '2026-10')
       and pg_temp.exc('despues', 'F11')->>'turno' = 'tarde',
       (select string_agg(distinct fila->>'mes', ',') from _d221 where etapa = 'despues');

-- 14. las otras excepciones no cambian (fila por fila) y el contador del Inicio tampoco
insert into _r221 (caso, ok, detalle)
select '14 otras excepciones idénticas y mismo contador del Inicio',
       not exists (select loc, fila from _f221 where etapa = 'antes' and fila->>'tipo' <> 'DESCUENTO_SIN_RESPALDO'
                   except all select loc, fila from _f221 where etapa = 'despues' and fila->>'tipo' <> 'DESCUENTO_SIN_RESPALDO')
       and not exists (select loc, fila from _f221 where etapa = 'despues' and fila->>'tipo' <> 'DESCUENTO_SIN_RESPALDO'
                       except all select loc, fila from _f221 where etapa = 'antes' and fila->>'tipo' <> 'DESCUENTO_SIN_RESPALDO')
       and not exists (select loc, valor from _a221 where etapa = 'antes' and valor like 'abiertas=%'
                       except select loc, valor from _a221 where etapa = 'despues'),
       (select string_agg(loc || ':' || n, ' ') from (select loc, count(*) n from _f221 where etapa = 'despues'
                                                       and fila->>'tipo' <> 'DESCUENTO_SIN_RESPALDO' group by loc) z);

-- 15. permisos: cajero 42501, manager de A en B 42501, manager en A sí; anon sin EXECUTE; núcleos cerrados
insert into _r221 (caso, ok, detalle)
select '15 permisos iguales: cajero y manager fuera de su local 42501; manager en su local ve 12 fact. / ₡5000',
       (select valor from _a221 where etapa = 'despues' and loc = 'prueba221a' and valor like 'cajero=%') = 'cajero=ERR:42501'
       and (select valor from _a221 where etapa = 'despues' and loc = 'prueba221b' and valor like 'manager_a=%') = 'manager_a=ERR:42501'
       and (select valor from _a221 where etapa = 'despues' and loc = 'prueba221a' and valor like 'manager_a=%') = 'manager_a=12 fact. / 5000'
       and not has_function_privilege('anon', 'public.club_reporte_descuentos(date,date,text)', 'execute')
       and not has_function_privilege('authenticated', 'public.club_reporte_descuentos__nucleo(date,date,text)', 'execute')
       and not has_function_privilege('authenticated', 'public.club_excepciones__nucleo(date,date,text,text)', 'execute'),
       (select string_agg(loc || ' ' || valor, ' · ') from _a221 where etapa = 'despues' and valor not like 'abiertas=%');

-- 17. corte lc_excepciones_desde (27-oct, en hora CR): K3 (26-oct 23:30 CR, ya 27-oct en UTC) y K5 no salen; K4 sí
insert into _r221 (caso, ok, detalle)
select '17 corte lc_excepciones_desde 27-oct (hora CR): salen K1, K4 y K6; no K3 (26-oct 23:30 CR) ni K5 (20-oct)',
       coalesce(pg_temp.dsr('c', 'prueba221c'), '—') = 'K1,K4,K6',
       coalesce(pg_temp.dsr('c', 'prueba221c'), '—');

-- 18. tolerancia del marcador con %: ±1,5 puntos. K1 (18 % con MK15) sale; K2 (16,4 % con MK15) queda respaldada
insert into _r221 (caso, ok, detalle)
select '18 marcador MK15 ±1,5: K1 al 18 % sale con marcador_pct [15]; K2 al 16,4 % respaldada',
       pg_temp.exc('c', 'K1')->'marcador_pct' = '[15]'::jsonb
       and (pg_temp.exc('c', 'K1')->>'descuento_pct')::numeric = 18
       and pg_temp.exc('c', 'K2') is null,
       coalesce(pg_temp.dsr('c', 'prueba221c'), '—') || ' | K1=' || coalesce(pg_temp.exc('c', 'K1')::text, '—');

-- 19. el pax no entra en el neto (decisión del dueño 3-dic): K6 al 10 % → Ficticio 10, neto 2700; el monto, el del PoS
insert into _r221 (caso, ok, detalle)
select '19 pax fuera del neto: K6 neto ₡2700, 10 %, Ficticio 10, reparto {F10: 300}, descuento_crc 300 del PoS',
       (pg_temp.exc('c', 'K6')->>'neto_crc')::numeric = 2700
       and (pg_temp.exc('c', 'K6')->>'descuento_pct')::numeric = 10
       and pg_temp.exc('c', 'K6')->>'clasificacion' = 'Ficticio 10'
       and pg_temp.reparto('c', 'K6') = '{"Ficticio 10": 300}'::jsonb
       and (pg_temp.exc('c', 'K6')->>'descuento_crc')::numeric = 300,
       coalesce(pg_temp.exc('c', 'K6')::text, '—');

-- 16. vuelta atrás (en esta misma transacción descartada): md5 de antes, misma lista y mismo reporte que antes
-- @@221R@@   (aquí va el cuerpo de scripts/sql/221_rollback.sql sin begin/commit)
select pg_temp.foto('rollback');
insert into _r221 (caso, ok, detalle)
select '16 rollback: núcleos 0b7b956e / 7a5e33e2; misma lista, mismo reporte y mismos permisos que antes',
       not exists (select fn, md5, secdef, cfg, vol, acl, dueno from _p221 where etapa = 'antes'
                   except select fn, md5, secdef, cfg, vol, acl, dueno from _p221 where etapa = 'rollback')
       and not exists (select loc, fila from _f221 where etapa = 'antes' except all select loc, fila from _f221 where etapa = 'rollback')
       and not exists (select loc, fila from _f221 where etapa = 'rollback' except all select loc, fila from _f221 where etapa = 'antes')
       and not exists (select loc, fila from _d221 where etapa = 'antes' except all select loc, fila from _d221 where etapa = 'rollback')
       and not exists (select loc, fila from _d221 where etapa = 'rollback' except all select loc, fila from _d221 where etapa = 'antes')
       and not exists (select loc, valor from _a221 where etapa = 'antes' except select loc, valor from _a221 where etapa = 'rollback'),
       (select string_agg(fn || '=' || left(md5, 8), ' ') from _p221 where etapa = 'rollback');

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r221;

-- ASSERT: cada caso que falla sale como WARNING («221 FALLA <caso> — <detalle>»), después el resumen
-- («221 RESUMEN: pasaron X / fallaron Y de 20») y, si Y > 0 o faltan casos, la transacción ABORTA con
-- «221-FALLAN: <casos> · pasaron X / fallaron Y». Este bloque NO lleva «exception when others».
do $$
declare
  r record;
  v_esp constant int := 20;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r221 where ok is not true order by n loop   -- null = falla
    raise warning '221 FALLA % — %', r.caso, coalesce(r.detalle, '(sin detalle)');
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r221;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '221 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '221 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '221-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
