-- 328_pruebas · Apple Wallet: aparatos, registros y avisos. UNA transacción descartada: aplica la 328, corre los casos y las
-- mutaciones, aplica el rollback y termina en un error que descarta todo. Se arma con scripts/sql/328_pruebas.py. Nunca prod.
-- Resultado: «328-OK …» o «328-FALLAN …». Todo ficticio. Cada escenario (e_*) arma lo suyo y devuelve si se cumple; las
-- mutaciones rompen UNA línea de una función y el escenario tiene que caer.
-- now() no avanza dentro de la transacción: la hora de cada evento se escribe a mano.
begin;
create temp table _antes on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
create temp table _antes_rel on commit drop as select relname, relkind from pg_class where relnamespace = 'public'::regnamespace;
-- @@328@@
create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;

-- ── ayudas ──
insert into public.locations (id, name) values ('p328a', 'Local Ficticio A'), ('p328b', 'Local Ficticio B') on conflict do nothing;
insert into public.club_config (location_id, nombre, wallet_apple_activo) values ('p328a', 'Ficticio A', true), ('p328b', 'Ficticio B', false);
create function pg_temp.t() returns text language sql as $f$ select 'pass.test.ejemplo.club'::text $f$;
create function pg_temp.push(n int) returns text language sql as $f$ select lpad(to_hex(n), 64, 'a') $f$;
create function pg_temp.miembro(p_loc text default 'p328a') returns uuid language plpgsql as $f$
declare v uuid; begin
  insert into public.club_miembros (location_id, tipo, nombre) values (p_loc, 'referente', 'Persona Ficticia') returning id into v; return v; end $f$;
create function pg_temp.evento(p_m uuid, p_hace interval default '5 minutes') returns bigint language sql as $f$
  insert into public.club_pase_eventos (miembro_id, motivo, creado_en) values (p_m, case when p_m is null then 'promociones' else 'movimiento' end, now() - p_hace) returning id $f$;
create function pg_temp.reg(p_ap text, n int, p_m uuid, p_t text default pg_temp.t()) returns text language sql as $f$
  select public.club_apple_registrar(p_ap, pg_temp.push(n), p_t, coalesce(public.club_apple_serie(p_m), p_m || '.' || repeat('0', 32))) $f$;
create function pg_temp.pend(p_ap text) returns boolean language sql as $f$
  select exists (select 1 from public.club_apple_pendientes(pg_temp.t(), 2000) p where p.aparato = p_ap) $f$;
/* Avisa todo lo pendiente con éxito y deja la cola al día (los eventos de «ahora» que crean las altas se envejecen). */
create function pg_temp.al_dia() returns void language plpgsql as $f$
begin
  update public.club_pase_eventos set creado_en = now() - interval '10 minutes' where creado_en > now() - interval '1 minute';
  perform public.club_apple_encolar();
  perform public.club_apple_avisado(pg_temp.t(), p.aparato, p.cambio, true) from public.club_apple_pendientes(pg_temp.t(), 2000) p;
end $f$;

-- «Regenerar», «Revocar» y «Regenerar QR» se llaman como lo hace la app: con la sesión de un owner ficticio
insert into auth.users (id, raw_user_meta_data) values ('00000000-0000-4000-8000-0000000328aa', '{"full_name": "Dueña Ficticia"}');
update public.profiles set role = 'owner', is_active = true where id = '00000000-0000-4000-8000-0000000328aa';
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000328aa", "role": "authenticated"}', true);
-- ── escenarios ──
create function pg_temp.e_registro() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); a text; b text; begin
  a := pg_temp.reg('aparato-reg1', 1, m); b := pg_temp.reg('aparato-reg1', 2, m);
  return a = 'nuevo' and b = 'ya_estaba' and (select push_token from public.club_apple_aparatos where aparato = 'aparato-reg1') = pg_temp.push(2)
     and (select count(*) from public.club_apple_registros where aparato = 'aparato-reg1') = 1 and pg_temp.reg('aparato-reg2', 3, gen_random_uuid()) = 'sin_miembro'
     and not exists (select 1 from public.club_apple_aparatos where aparato = 'aparato-reg2'); end $f$;
create function pg_temp.e_nuevo_pendiente() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); begin perform pg_temp.al_dia(); perform pg_temp.reg('aparato-nuevo', 10, m); return pg_temp.pend('aparato-nuevo'); end $f$;
create function pg_temp.e_tope() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); n int; begin
  for n in 1..20 loop if pg_temp.reg('aparato-tope' || n, 100 + n, m) <> 'nuevo' then return false; end if; end loop;
  update public.club_apple_aparatos set actualizado_en = now() - interval '9 days' where aparato = 'aparato-tope7';   -- el que hace más que no se registra
  if pg_temp.reg('aparato-tope21', 121, m) <> 'nuevo' then return false; end if;
  return (select count(*) from public.club_apple_registros where miembro_id = m) = 20
     and not exists (select 1 from public.club_apple_aparatos where aparato = 'aparato-tope7') and exists (select 1 from public.club_apple_registros where aparato = 'aparato-tope21'); end $f$;
/* la serie: estable, y cambia con cada acción real de la app; la tarjeta anterior queda reemplazada */
create function pg_temp.e_serie() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); s text[]; a text; begin
  s := array[public.club_apple_serie(m)];
  if s[1] <> public.club_apple_serie(m) or s[1] !~ ('^' || m || '\.[0-9a-f]{32}$') then return false; end if;
  foreach a in array array['regenerar', 'qr', 'revocar', 'regenerar', 'revocar', 'regenerar'] loop
    if a = 'qr' then perform public.club_miembro_regenerar_codigo(m); else perform public.club_pase_token(m, a); end if;
    if (public.club_apple_serie(m) is null) <> (a = 'revocar') or public.club_apple_activo(m) = (a = 'revocar') then return false; end if;
    if a <> 'revocar' then if public.club_apple_serie(m) = any (s) then return false; end if; s := s || public.club_apple_serie(m); end if;
  end loop;
  update public.club_miembros set nombre = 'Otro Nombre Ficticio' where id = m;
  return cardinality(s) = 5 and public.club_apple_serie(m) = s[5] and public.club_apple_serie(gen_random_uuid()) is null; end $f$;
create function pg_temp.e_reemplazada() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); vieja text := public.club_apple_serie(m); n int; begin
  perform pg_temp.reg('aparato-vieja', 50, m); perform pg_temp.al_dia();
  perform public.club_pase_token(m, 'regenerar');
  update public.club_pase_eventos set creado_en = now() - interval '1 minute' where miembro_id = m;
  if public.club_apple_registrar('aparato-otro', pg_temp.push(51), pg_temp.t(), vieja) <> 'reemplazada' then return false; end if;
  perform public.club_apple_encolar();
  if not pg_temp.pend('aparato-vieja') then return false; end if;                 -- un aviso, para que baje su anulación
  perform pg_temp.al_dia(); perform pg_temp.evento(m); perform pg_temp.evento(null); n := public.club_apple_encolar();
  if pg_temp.pend('aparato-vieja') then return false; end if;
  return pg_temp.reg('aparato-vieja', 50, m) = 'nuevo'; end $f$;   -- la agregó de nuevo
create function pg_temp.e_borrar() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); m2 uuid := pg_temp.miembro(); queda boolean; begin
  perform pg_temp.reg('aparato-borra', 20, m); perform pg_temp.reg('aparato-borra', 20, m2);
  perform public.club_apple_borrar('aparato-borra', pg_temp.t(), public.club_apple_serie(m));
  queda := exists (select 1 from public.club_apple_aparatos where aparato = 'aparato-borra') and (select count(*) from public.club_apple_registros where aparato = 'aparato-borra') = 1;
  perform public.club_apple_borrar('aparato-borra', pg_temp.t(), public.club_apple_serie(m2));
  return queda and not exists (select 1 from public.club_apple_aparatos where aparato = 'aparato-borra'); end $f$;
create function pg_temp.e_solo_el_suyo() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); m2 uuid := pg_temp.miembro(); begin
  perform pg_temp.reg('aparato-uno', 30, m); perform pg_temp.reg('aparato-dos', 31, m2); perform pg_temp.al_dia();
  if pg_temp.pend('aparato-uno') or pg_temp.pend('aparato-dos') then return false; end if;
  perform pg_temp.evento(m); perform public.club_apple_encolar();
  return pg_temp.pend('aparato-uno') and not pg_temp.pend('aparato-dos'); end $f$;
create function pg_temp.e_global() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); m2 uuid := pg_temp.miembro(); begin
  perform pg_temp.reg('aparato-g1', 32, m); perform pg_temp.reg('aparato-g2', 33, m2); perform pg_temp.al_dia();
  perform pg_temp.evento(null); perform public.club_apple_encolar();
  return pg_temp.pend('aparato-g1') and pg_temp.pend('aparato-g2'); end $f$;
/* un evento con número menor que confirma tarde: el reciente (de otra persona) no puede dejarlo detrás del cursor */
create function pg_temp.e_en_vuelo() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); m2 uuid := pg_temp.miembro(); bajo bigint; alto bigint; begin
  perform pg_temp.reg('aparato-vuelo', 34, m); perform pg_temp.al_dia();
  bajo := pg_temp.evento(m, '5 seconds'); alto := pg_temp.evento(m2, '5 seconds');
  delete from public.club_pase_eventos where id = bajo;                       -- todavía no se ve
  perform public.club_apple_encolar();
  insert into public.club_pase_eventos (id, miembro_id, motivo, creado_en) overriding system value values (bajo, m, 'movimiento', now() - interval '5 seconds');
  if pg_temp.pend('aparato-vuelo') then return false; end if;
  update public.club_pase_eventos set creado_en = now() - interval '40 seconds' where id in (bajo, alto);   -- pasó el rato
  perform public.club_apple_encolar();
  return pg_temp.pend('aparato-vuelo'); end $f$;
/* un fallo no pierde el aviso; el éxito lo apaga; un cambio que llega durante el envío sigue pendiente */
create function pg_temp.e_fallo() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); v bigint; begin
  perform pg_temp.reg('aparato-fallo', 35, m); perform pg_temp.al_dia(); perform pg_temp.evento(m); perform public.club_apple_encolar();
  select cambio into v from public.club_apple_pendientes(pg_temp.t(), 2000) where aparato = 'aparato-fallo';
  perform public.club_apple_avisado(pg_temp.t(), 'aparato-fallo', v, false);
  if not pg_temp.pend('aparato-fallo') then return false; end if;
  perform public.club_apple_avisado(pg_temp.t(), 'aparato-fallo', v, true);
  return not pg_temp.pend('aparato-fallo'); end $f$;
create function pg_temp.e_durante() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); v bigint; begin
  perform pg_temp.reg('aparato-durante', 36, m); perform pg_temp.al_dia(); perform pg_temp.evento(m); perform public.club_apple_encolar();
  select cambio into v from public.club_apple_pendientes(pg_temp.t(), 2000) where aparato = 'aparato-durante';
  perform pg_temp.evento(m); perform public.club_apple_encolar();             -- cambió mientras se mandaba
  perform public.club_apple_avisado(pg_temp.t(), 'aparato-durante', v, true);
  return pg_temp.pend('aparato-durante'); end $f$;
create function pg_temp.e_orden() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); begin
  perform pg_temp.al_dia(); perform pg_temp.reg('aparato-a-falla', 37, m); perform pg_temp.reg('aparato-b-nuevo', 38, m);
  perform public.club_apple_avisado(pg_temp.t(), 'aparato-a-falla', 1, false);
  return (select aparato from public.club_apple_pendientes(pg_temp.t(), 1)) = 'aparato-b-nuevo'; end $f$;
create function pg_temp.e_un_aviso() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); m2 uuid := pg_temp.miembro(); begin
  perform pg_temp.reg('aparato-doble', 39, m); perform pg_temp.reg('aparato-doble', 39, m2);
  return (select count(*) from public.club_apple_pendientes(pg_temp.t(), 2000) where aparato = 'aparato-doble') = 1; end $f$;
create function pg_temp.e_cambiados() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); m2 uuid := pg_temp.miembro(); j jsonb; k jsonb; begin
  perform pg_temp.reg('aparato-lista', 40, m); perform pg_temp.reg('aparato-lista', 40, m2); perform pg_temp.al_dia();
  j := public.club_apple_cambiados('aparato-lista', pg_temp.t(), null);
  if jsonb_array_length(j->'serialNumbers') <> 2 or jsonb_typeof(j->'lastUpdated') <> 'string' then return false; end if;
  if public.club_apple_cambiados('aparato-lista', pg_temp.t(), (j->>'lastUpdated')::bigint) is not null then return false; end if;
  perform pg_temp.evento(m2); perform public.club_apple_encolar();
  k := public.club_apple_cambiados('aparato-lista', pg_temp.t(), (j->>'lastUpdated')::bigint);
  return k->'serialNumbers' = jsonb_build_array(public.club_apple_serie(m2)) and (k->>'lastUpdated')::bigint > (j->>'lastUpdated')::bigint
     and public.club_apple_cambiados('aparato-que-no-existe', pg_temp.t(), null) is null; end $f$;
/* una copia de prod en staging: el registro del otro ambiente ni se avisa ni se lista */
create function pg_temp.e_otro_ambiente() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); begin
  perform pg_temp.reg('aparato-prod', 41, m, 'pass.test.otro.club');
  return not pg_temp.pend('aparato-prod') and public.club_apple_cambiados('aparato-prod', pg_temp.t(), null) is null
     and exists (select 1 from public.club_apple_pendientes('pass.test.otro.club', 10) where aparato = 'aparato-prod'); end $f$;
create function pg_temp.e_muerto() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); viejo int; n int; begin
  perform pg_temp.reg('aparato-muerto', 42, m); perform pg_temp.reg('aparato-vivo', 43, m);
  viejo := public.club_apple_token_muerto(pg_temp.push(42), now() - interval '1 hour');   -- murió antes de este registro: se queda
  n := public.club_apple_token_muerto(pg_temp.push(42), now() + interval '1 second');
  return viejo = 0 and n = 1 and not exists (select 1 from public.club_apple_registros where aparato = 'aparato-muerto')
     and exists (select 1 from public.club_apple_registros where aparato = 'aparato-vivo') and public.club_apple_token_muerto(pg_temp.push(43)) = 1; end $f$;
create function pg_temp.e_bandera() returns boolean language plpgsql as $f$
declare a uuid := pg_temp.miembro('p328a'); b uuid := pg_temp.miembro('p328b'); begin
  return public.club_apple_activo(a) and not public.club_apple_activo(b) and public.club_apple_activo(gen_random_uuid()) is false; end $f$;
create function pg_temp.e_ultimo() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); begin
  delete from public.club_pase_eventos where miembro_id = m or miembro_id is null;
  if public.club_apple_ultimo_cambio(m) is not null then return false; end if;
  perform pg_temp.evento(m, '3 hours'); if public.club_apple_ultimo_cambio(m) <> now() - interval '3 hours' then return false; end if;
  perform pg_temp.evento(null, '1 hour'); return public.club_apple_ultimo_cambio(m) = now() - interval '1 hour'; end $f$;
/* de verdad: un canje escribe el evento por su trigger y el aviso sale */
create function pg_temp.e_movimiento_real() returns boolean language plpgsql as $f$
declare m uuid := pg_temp.miembro(); begin
  perform pg_temp.reg('aparato-real', 44, m); perform pg_temp.al_dia();
  insert into public.club_movimientos (miembro_id, location_id, tipo, personas, personas_por_credito, valor_credito_crc, nota) values (m, 'p328a', 'ajuste', 6, 6, 18000, 'prueba ficticia');
  update public.club_pase_eventos set creado_en = now() - interval '1 minute' where miembro_id = m;
  perform public.club_apple_encolar(); return pg_temp.pend('aparato-real'); end $f$;

/* Corre un escenario y descarta lo que hizo. */
create function pg_temp.correr(p_e text) returns text language plpgsql as $f$
declare v boolean; begin
  begin execute format('select pg_temp.%I()', p_e) into v; raise exception 'deshacer'; exception when raise_exception then
    if sqlerrm <> 'deshacer' then return sqlerrm; end if; end;
  return case when v then 'ok' else 'no se cumple' end;
exception when others then return sqlstate || ' ' || sqlerrm; end $f$;
insert into _r (caso, ok, detalle) select x.c, pg_temp.correr(x.e) = 'ok', pg_temp.correr(x.e) from (values
  ('R01 registrar: nuevo, ya estaba (con el push token nuevo) y persona que no existe', 'e_registro'),
  ('R02 un registro nuevo nace con aviso pendiente', 'e_nuevo_pendiente'), ('R03 20 aparatos por persona: el más viejo cede el lugar', 'e_tope'),
  ('S01 la serie cambia al regenerar, revocar o cambiar QR y portal, y nunca se repite', 'e_serie'),
  ('S02 la tarjeta reemplazada: no se registra, recibe UN aviso y no sigue los cambios', 'e_reemplazada'),
  ('R04 borrar un pase deja los otros; sin pases se va el aparato', 'e_borrar'),
  ('A01 un evento marca solo a los iPhone de esa persona', 'e_solo_el_suyo'), ('A02 un evento global marca a todos', 'e_global'),
  ('A03 un evento que confirma tarde no queda detrás del cursor', 'e_en_vuelo'), ('A04 un fallo no pierde el aviso; el éxito lo apaga', 'e_fallo'),
  ('A05 un cambio que llega durante el envío sigue pendiente', 'e_durante'), ('A06 el que falla no tapa a los demás', 'e_orden'),
  ('A07 dos pases en un iPhone: un solo aviso', 'e_un_aviso'), ('A08 un ajuste de créditos de verdad termina en aviso', 'e_movimiento_real'),
  ('L01 lista de cambiados con la marca de Apple', 'e_cambiados'), ('L02 el otro ambiente no se avisa ni se lista', 'e_otro_ambiente'),
  ('M01 token muerto: se borra ese aparato, salvo que se haya registrado después', 'e_muerto'), ('F01 bandera por local', 'e_bandera'),
  ('F02 último cambio: propio o global', 'e_ultimo')) x(c, e);

-- ── permisos ──
create function pg_temp.puede(p_rol text, p_sql text) returns text language plpgsql as $f$
begin execute format('set local role %I', p_rol); execute p_sql; reset role; return 'pasó';
exception when others then reset role; return sqlstate; end $f$;
insert into _r (caso, ok, detalle)
  select format('P %s no puede: %s', rol, q), pg_temp.puede(rol, q) = '42501', pg_temp.puede(rol, q)
    from unnest(array['anon', 'authenticated']) rol, unnest(array['select * from public.club_apple_aparatos', 'select * from public.club_apple_registros',
      'insert into public.club_apple_aparatos (aparato, push_token) values (''aparato-x'', repeat(''a'', 64))', 'select nextval(''public.club_apple_cambio_seq'')',
      'select public.club_apple_encolar()', 'select * from public.club_apple_pendientes(''pass.test.ejemplo.club'')',
      'select public.club_apple_registrar(''aparato-x'', repeat(''a'', 64), ''pass.test.ejemplo.club'', ''x'')',
      'select public.club_apple_borrar(''aparato-x'', ''pass.test.ejemplo.club'', ''x'')',
      'select public.club_apple_cambiados(''aparato-x'', ''pass.test.ejemplo.club'', null)', 'select public.club_apple_avisado(''pass.test.ejemplo.club'', ''aparato-x'', 1, true)',
      'select public.club_apple_token_muerto(repeat(''a'', 64))', 'select public.club_apple_serie(gen_random_uuid())', 'select public.club_apple_activo(gen_random_uuid())', 'select public.club_apple_ultimo_cambio(gen_random_uuid())']) q;
select pg_temp.r('P service_role sí usa las funciones', pg_temp.puede('service_role', 'select public.club_apple_encolar()') = 'pasó'
  and pg_temp.puede('service_role', 'select * from public.club_apple_pendientes(''pass.test.ejemplo.club'')') = 'pasó');
select pg_temp.r('P RLS prendida, sin políticas', (select count(*) from pg_class where oid in ('public.club_apple_aparatos'::regclass, 'public.club_apple_registros'::regclass) and relrowsecurity) = 2
  and not exists (select 1 from pg_policy where polrelid in ('public.club_apple_aparatos'::regclass, 'public.club_apple_registros'::regclass)));
select pg_temp.r('P las 10 funciones: definer, con search_path fijo', (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname like 'club\_apple\_%'
  and prosecdef and proconfig::text like '%search_path=public, pg_temp%') = 10);
select pg_temp.r('P sin columnas de datos personales', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name like 'club\_apple\_%'
  and column_name ~ 'nombre|tel|mail|whats|cedula|modelo|ip'));
select pg_temp.r('P la 328 no enciende la bandera', not exists (select 1 from public.club_config where wallet_apple_activo and location_id not like 'p328%'));

-- ── mutaciones ──
create function pg_temp.mutar(p_mut text, p_fn text, p_de text, p_a text, p_e text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(('public.' || p_fn)::regprocedure); v text; begin
  if position(p_de in d) = 0 then perform pg_temp.r('MUT ' || p_mut, false, 'no está el texto a romper'); return; end if;
  begin execute replace(d, p_de, p_a); v := pg_temp.correr(p_e); raise exception 'deshacer'; exception when raise_exception then
    if sqlerrm <> 'deshacer' then v := sqlerrm; end if; end;
  perform pg_temp.r('MUT ' || p_mut || ' → cae', v = 'no se cumple', v); end $f$;
select pg_temp.mutar('M1 no actualiza el push token', 'club_apple_registrar(text,text,text,text)', 'set push_token = excluded.push_token, ', 'set ', 'e_registro');
select pg_temp.mutar('M2 cede el más nuevo', 'club_apple_registrar(text,text,text,text)', 'a.actualizado_en desc', 'a.actualizado_en', 'e_tope');
select pg_temp.mutar('M16 la serie no mira el token del pase', 'club_apple_serie(uuid)', 'm.token_pase || ''|'' ||', '''x'' ||', 'e_serie');
select pg_temp.mutar('M17 la serie no mira el portal', 'club_apple_serie(uuid)', '|| m.token_portal', '', 'e_serie');
select pg_temp.mutar('M18 registra una reemplazada', 'club_apple_registrar(text,text,text,text)', 'is distinct from p_serie', 'is null', 'e_reemplazada');
select pg_temp.mutar('M19 la reemplazada sigue recibiendo avisos', 'club_apple_encolar()', 'not r.cerrada and', '', 'e_reemplazada');
select pg_temp.mutar('M20 revocado sigue ofreciendo tarjeta', 'club_apple_activo(uuid)', ' and m.token_pase is not null', '', 'e_serie');
select pg_temp.mutar('M3 borra el aparato con pases vivos', 'club_apple_borrar(text,text,text)', 'and not exists (select 1 from public.club_apple_registros r where r.aparato = a.aparato)', '', 'e_borrar');
select pg_temp.mutar('M4 un evento marca a todos', 'club_apple_encolar()', 'and e.miembro_id is null)', ')', 'e_solo_el_suyo');
select pg_temp.mutar('M5 los globales no marcan', 'club_apple_encolar()', 'and e.miembro_id is null)', 'and false)', 'e_global');
select pg_temp.mutar('M6 sin la espera de 30 segundos', 'club_apple_encolar()', $$x.creado_en > now() - interval '30 seconds'$$, 'false', 'e_en_vuelo');
select pg_temp.mutar('M7 un fallo se da por avisado', 'club_apple_avisado(text,text,bigint,boolean)', 'when p_ok then', 'when true then', 'e_fallo');
select pg_temp.mutar('M8 avisado pisa un cambio posterior', 'club_apple_avisado(text,text,bigint,boolean)', 'least(cambio, p_cambio)', 'cambio', 'e_durante');
select pg_temp.mutar('M9 el que falla queda primero', 'club_apple_pendientes(text,integer)', 'max(r.intentado_en) nulls first, ', '', 'e_orden');
select pg_temp.mutar('M10 lista todo siempre', 'club_apple_cambiados(text,text,bigint)', ' and r.cambio > coalesce(p_desde, 0)', '', 'e_cambiados');
select pg_temp.mutar('M11 avisa los del otro ambiente', 'club_apple_pendientes(text,integer)', 'r.pass_type_id = p_tipo and', '', 'e_otro_ambiente');
select pg_temp.mutar('M12 lista los del otro ambiente', 'club_apple_cambiados(text,text,bigint)', ' and r.pass_type_id = p_tipo', '', 'e_otro_ambiente');
select pg_temp.mutar('M13 borra uno que se volvió a registrar', 'club_apple_token_muerto(text,timestamp with time zone)', ' and actualizado_en <= coalesce(p_desde, now())', '', 'e_muerto');
select pg_temp.mutar('M14 la bandera no mira el local', 'club_apple_activo(uuid)', 'c.wallet_apple_activo', 'true', 'e_bandera');
select pg_temp.mutar('M15 el último cambio ignora los globales', 'club_apple_ultimo_cambio(uuid)', 'where e.miembro_id is null', 'where false', 'e_ultimo');

-- ── vuelta atrás ──
insert into public.club_pase_cursor (nombre, ultimo_id) values ('google', 7) on conflict do nothing;
-- @@328R@@
select pg_temp.r('V01 no queda ninguna función de más ni distinta (cuerpo y permisos)', not exists (
  (select f, h, acl from _antes except select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace)
  union all (select p.oid::regprocedure::text, md5(p.prosrc), p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace except select f, h, acl from _antes)));
select pg_temp.r('V02 no queda tabla, índice ni secuencia de más o de menos', not exists (
  (select relname, relkind from _antes_rel except select relname, relkind from pg_class where relnamespace = 'public'::regnamespace)
  union all (select relname, relkind from pg_class where relnamespace = 'public'::regnamespace except select relname, relkind from _antes_rel)));
select pg_temp.r('V03 el cursor de Google sigue', exists (select 1 from public.club_pase_cursor where nombre = 'google') and not exists (select 1 from public.club_pase_cursor where nombre = 'apple'));

do $fin$
declare v_mal text; v_n int; v_m int;
begin
  select count(*), count(*) filter (where caso like 'MUT %'), string_agg(caso || coalesce(' [' || left(detalle, 300) || ']', ''), E'\n') filter (where not ok) into v_n, v_m, v_mal from _r;
  if v_mal is null then raise exception '328-OK % casos (% mutaciones caen)', v_n, v_m;
  else raise exception E'328-FALLAN de %:\n%', v_n, v_mal; end if;
end $fin$;
rollback;
