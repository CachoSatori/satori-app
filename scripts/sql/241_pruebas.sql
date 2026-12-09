-- 241_pruebas · resto del 377 (terminar_reemplazo_pago: el camino sin la RPC atómica pasa la foto al nuevo) y 385 (un
-- borrado directo de cash_movements con cosas ligadas se frena; la cascada y los borrados del cierre siguen igual).
-- Transacción que termina en ROLLBACK: no deja nada. LOCAL FICTICIO ('prueba-241'), usuarios, proveedor, fotos, saldos a
-- favor y montos inventados (correo sin dominio real, clave ficticia). Corre en STAGING (ref hwiatgic…) o en un Postgres
-- local descartable. Nunca contra PROD.
-- Se arma y se corre con scripts/sql/241_pruebas.py. MARCADORES (los llena el .py): preludio (la 238 si la base no la
-- tiene) · la 241 (rota a propósito con --mutar; vacía con --mutar viejas) · la 241 y su vuelta atrás como texto.
begin;
-- @@preludio@@
create temp table _r241 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r241 to public;
grant usage on sequence _r241_n_seq to public;
create temp table _t241 (k text primary key, v text) on commit drop;
insert into _t241 values ('m241', @@241_texto@@), ('rb241', @@241_rollback_texto@@);
grant select on _t241 to public;

-- @@241@@

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.ok(caso text, ok boolean, detalle text) returns void language sql as
$$ insert into _r241 (caso, ok, detalle) values ($1, coalesce($2, false), $3) $$;
create temp table _c241 on commit drop as
select '00000000-0000-4000-8241-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8241-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8241-0000000000c1'::uuid as caj,
       '00000000-0000-4000-8241-0000000000d1'::uuid as mgr_otro,
       '00000000-0000-4000-8241-0000000000f1'::uuid as prov,
       '00000000-0000-4000-8241-0000000000f2'::uuid as prov2,
       '00000000-0000-4000-8241-000000000051'::uuid as ses,
       '00000000-0000-4000-8241-000000000052'::uuid as ses2,
       '00000000-0000-4000-8241-000000000061'::uuid as ing,
       'prueba-241'::text as loc;
grant select on _c241 to public;
create function pg_temp.u(k text) returns uuid language sql stable as $$
  select case k when 'owner' then owner_id when 'mgr' then mgr when 'caj' then caj when 'mgr_otro' then mgr_otro
                when 'prov' then prov when 'prov2' then prov2 when 'ses' then ses when 'ses2' then ses2 when 'ing' then ing
                else ('00000000-0000-4000-8241-' || k)::uuid end from _c241 $$;
create function pg_temp.como(k text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(k), 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', pg_temp.u(k)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;
end $$;
create function pg_temp.fin() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', '', true);
end $$;
-- Corre un SQL como un rol y DEJA lo que hizo: 'ok' · 'error:<sqlstate> <mensaje>'. 'anon' = rol anon sin usuario.
create function pg_temp.llama(k text, q text) returns text language plpgsql as $$
declare r text := 'ok';
begin
  if k = 'anon' then set local role anon; else perform pg_temp.como(k); end if;
  begin
    execute q;
  exception when others then r := 'error:' || sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.fin();
  return r;
end $$;
create function pg_temp.terminar(k text, viejo text, nuevo text, conclave boolean default false) returns text language sql as $$
  select pg_temp.llama(k, format('select public.terminar_reemplazo_pago(%L::uuid, %L::uuid%s)', pg_temp.u(viejo), pg_temp.u(nuevo),
    case when conclave then ', ''gerente-241-ficticio'', ''clave-ficticia-241''' else '' end)) $$;
create function pg_temp.borrar_directo(k text, mov text) returns text language sql as $$
  select pg_temp.llama(k, format('delete from public.cash_movements where id = %L::uuid', pg_temp.u(mov))) $$;
create function pg_temp.existe(mov text) returns boolean language sql stable as $$
  select exists (select 1 from public.cash_movements where id = pg_temp.u(mov)) $$;
create function pg_temp.foto_en(doc text) returns uuid language sql stable as $$
  select linked_movement_id from public.documents where id = pg_temp.u(doc) $$;
-- Un pago a proveedor (viejo o nuevo de un cambio). id = client_op_id, como los del aparato.
create function pg_temp.pago(k text, cuando timestamptz, loc text default 'prueba-241', tipo text default 'egreso_mercaderia',
                              cop text default null, prv text default 'prov', ses_k text default 'ses', monto numeric default 10000)
  returns void language sql as $$
  insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency,
                                     description, supplier_id, supplier_name, method, caja_origen, subcategory, status, location_id, created_at)
  -- ($3 y no «loc»: en una función SQL la columna _c241.loc le gana al parámetro del mismo nombre)
  select pg_temp.u($1), coalesce(pg_temp.u($5), pg_temp.u($1)), pg_temp.u($7), c.owner_id, $4, $8, 0, 'CRC', 'pago ficticio 241', pg_temp.u($6), 'Proveedor ficticio',
         'Efectivo', 'Caja Proveedores', 'Proveedor mercadería', 'aprobado', $3, $2
    from _c241 c $$;
-- El viejo anotado para ese nuevo en cash_reemplazo_pares (SQL dinámico: sin la 241 la tabla no está y da null).
create function pg_temp.par(nuevo text) returns uuid language plpgsql as $$
declare v uuid;
begin
  execute 'select viejo_id from public.cash_reemplazo_pares where nuevo_id = $1' into v using pg_temp.u(nuevo);
  return v;
exception when others then return null;
end $$;
create function pg_temp.foto(doc text, mov text) returns void language sql as $$
  insert into public.documents (id, image_path, tipo, estado, linked_movement_id, created_by)
  values (pg_temp.u(doc), 'prueba-241/' || doc || '.jpg', 'factura', 'procesado', pg_temp.u(mov), pg_temp.u('owner')) $$;

-- ── fixtures ───────────────────────────────────────────────────────────────────────────────────────────────────────
insert into public.locations (id, name, is_active) values ('prueba-241', 'Local de prueba 241', false), ('prueba-241b', 'Otro local de prueba 241', false)
  on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 241"}'::jsonb from _c241 c, unnest(array[c.owner_id, c.mgr, c.caj, c.mgr_otro]) x;
insert into public.profiles (id, full_name) select x, 'Ficticio 241' from _c241 c, unnest(array[c.owner_id, c.mgr, c.caj, c.mgr_otro]) x
  on conflict (id) do nothing;
update auth.users u set email = 'gerente-241-ficticio',
       encrypted_password = extensions.crypt('clave-ficticia-241', extensions.gen_salt('bf')) from _c241 c where u.id = c.mgr;
update public.profiles p set role = 'owner'::public.user_role,   is_active = true from _c241 c where p.id = c.owner_id;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c241 c where p.id in (c.mgr, c.mgr_otro);
update public.profiles p set role = 'cajero'::public.user_role,  is_active = true from _c241 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, loc from _c241;
insert into public.profile_locations (profile_id, location_id) select caj, loc from _c241;
insert into public.profile_locations (profile_id, location_id) select mgr_otro, 'prueba-241b' from _c241;
insert into public.suppliers (id, name) select prov, 'Proveedor ficticio 241' from _c241;
insert into public.suppliers (id, name) select prov2, 'Otro proveedor ficticio 241' from _c241;
insert into public.cash_sessions (id, session_date, opened_by, status, initial_service_crc, initial_suppliers_crc, location_id)
select ses, date '2026-12-01', owner_id, 'open', 0, 0, loc from _c241;
insert into public.cash_sessions (id, session_date, opened_by, status, initial_service_crc, initial_suppliers_crc, location_id)
select ses2, date '2026-12-02', owner_id, 'open', 0, 0, loc from _c241;
insert into public.ingredients (id, name, unit, current_stock, min_stock, cost_per_unit)
select ing, 'Ingrediente de prueba 241', 'kg', 10, 1, 100 from _c241;

-- Cambios a medias: viejo 1…a<n> (10:00) y su nuevo 1…b<n> (10:05), los dos en la base (el nuevo ya se sincronizó).
select pg_temp.pago('1000000000a' || g, '2026-12-01 10:00-06') from generate_series(1, 9) g;
select pg_temp.pago('1000000000b' || g, '2026-12-01 10:05-06') from generate_series(1, 9) g;
select pg_temp.foto('2000000000a1', '1000000000a1'), pg_temp.foto('2000000000a2', '1000000000a1');   -- dos fotos en A1
select pg_temp.foto('2000000000a3', '1000000000a3');   -- A3: cajero sin clave
select pg_temp.foto('2000000000a4', '1000000000a4');   -- A4: el nuevo no está
select pg_temp.foto('2000000000a5', '1000000000a5');   -- A5: saldo a favor vivo
select pg_temp.foto('2000000000a7', '1000000000a7');   -- A7: cajero con clave de gerencia
-- «Nuevos» que NO son el reemplazo de A6: de otro local, id ≠ client_op_id, no es pago a proveedor, de otro turno.
select pg_temp.pago('1000000000c1', '2026-12-01 10:05-06', 'prueba-241b');
select pg_temp.pago('1000000000c3', '2026-12-01 10:05-06', cop => '1000000000c9');
select pg_temp.pago('1000000000c4', '2026-12-01 10:05-06', tipo => 'egreso_operativo');
select pg_temp.pago('1000000000c6', '2026-12-02 10:05-06', ses_k => 'ses2');
-- C5: pago AJENO (otro proveedor y otro monto, mismo turno y local). C7: el nuevo de A2 con el reloj del aparato atrasado.
select pg_temp.pago('1000000000c5', '2026-12-01 10:05-06', prv => 'prov2', monto => 77000);
select pg_temp.pago('1000000000c7', '2026-12-01 09:00-06', monto => 12000);
select pg_temp.foto('2000000000b2', '1000000000a2');
select pg_temp.foto('2000000000a6', '1000000000a6');
insert into public.supplier_credits (id, supplier_id, origin, amount_crc, fecha_origen, motivo, referencia, source_movement_id, created_by)
select pg_temp.u('3000000000a5'), prov, 'sobrepago', 5000, date '2026-12-01', 'prueba 241', 'REF-241', pg_temp.u('1000000000a5'), owner_id from _c241;

-- Borrado directo: movimientos E1…E9 (pagos a proveedor) con una sola cosa ligada cada uno.
select pg_temp.pago('1000000000e' || g, '2026-12-01 11:00-06') from generate_series(1, 9) g;
select pg_temp.foto('2000000000e1', '1000000000e1');                                                       -- E1 foto
insert into public.supplier_credits (id, supplier_id, origin, amount_crc, fecha_origen, motivo, referencia, source_movement_id, created_by)
select pg_temp.u('3000000000e2'), prov, 'sobrepago', 5000, date '2026-12-01', 'prueba 241', 'REF-241', pg_temp.u('1000000000e2'), owner_id from _c241;  -- E2 sobrepago
insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit, unit_cost, notes, cash_movement_id)
select ing, 'purchase', 1, 'kg', 100, 'prueba 241', pg_temp.u('1000000000e3') from _c241;                  -- E3 libro
insert into public.inventory_review_task (cash_movement_id) values (pg_temp.u('1000000000e4'));             -- E4 tarea
insert into public.supplier_credits (id, supplier_id, origin, amount_crc, fecha_origen, motivo, referencia, created_by)
select pg_temp.u('3000000000e5'), prov, 'nota_credito', 5000, date '2026-12-01', 'prueba 241', 'REF-241', owner_id from _c241;
insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by, client_op_id)
select pg_temp.u('3000000000e5'), pg_temp.u('1000000000e5'), 1000, owner_id, gen_random_uuid() from _c241;  -- E5 crédito aplicado activo
insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by, client_op_id, reversed)
select pg_temp.u('3000000000e5'), pg_temp.u('1000000000e6'), 1000, owner_id, gen_random_uuid(), true from _c241;  -- E6 solo reversada
insert into public.supplier_credits (id, supplier_id, origin, amount_crc, fecha_origen, motivo, referencia, source_movement_id, created_by)
select pg_temp.u('3000000000e7'), prov, 'nota_credito', 5000, date '2026-12-01', 'prueba 241', 'REF-241', pg_temp.u('1000000000e7'), owner_id from _c241;  -- E7 NC (no sobrepago)
select pg_temp.foto('2000000000e8', '1000000000e8');                                                       -- E8 foto (cascada)
-- E9: nada ligado.
-- Filas del cierre como las de la 071 (ventas del cierre, retiro, ajuste) del 2026-12-02: nada ligado.
insert into public.cash_movements (session_id, created_by, movement_type, amount_crc, amount_usd, currency, description, subcategory,
                                   supplier_name, employee_name, shift, caja_origen, method, status, location_id)
select null, owner_id, t, 1000, 0, 'CRC', d, s, '', '', '', 'Caja Fuerte', 'Efectivo', 'aprobado', loc
  from _c241, (values ('ingreso', 'Ventas efectivo 2026-12-02', 'Ventas cierre'), ('traspaso', 'Retiro dueños a banco 2026-12-02', 'Caja Fuerte → Banco'),
                      ('egreso_operativo', 'Ajuste de cierre 2026-12-02 · Faltante · prueba', 'Ajuste de cierre')) x(t, d, s);

-- ── 01 · la guarda: re-correr la 241 se para («ya aplicada») ─────────────────────────────────────────────────────
do $c01$
declare v_err text;
begin
  begin
    begin execute (select v from _t241 where k = 'm241'); v_err := 'corrió';
    exception when others then v_err := sqlerrm; end;
    raise exception 'deshacer-01';
  exception when others then if sqlerrm <> 'deshacer-01' then v_err := 'inesperado: ' || sqlerrm; end if;
  end;
  perform pg_temp.ok('01 guarda: re-correr la 241 → se para sin tocar nada', v_err like '241: ya aplicada%', v_err);
end $c01$;

-- ── 10 · terminar (owner): las DOS fotos pasan al nuevo y el viejo se borra por la cascada con la nota ─────────────
do $c10$
declare r text := pg_temp.terminar('owner', '1000000000a1', '1000000000b1');
begin
  perform pg_temp.ok('10a terminar: listo', r = 'ok', r);
  perform pg_temp.ok('10b el viejo ya no está y el nuevo sí', not pg_temp.existe('1000000000a1') and pg_temp.existe('1000000000b1'), null);
  perform pg_temp.ok('10c las dos fotos del viejo quedan en el nuevo',
    pg_temp.foto_en('2000000000a1') = pg_temp.u('1000000000b1') and pg_temp.foto_en('2000000000a2') = pg_temp.u('1000000000b1'),
    coalesce(pg_temp.foto_en('2000000000a1')::text, 'sin pago') || ' / ' || coalesce(pg_temp.foto_en('2000000000a2')::text, 'sin pago'));
  perform pg_temp.ok('10d rastro de la cascada con la nota del reemplazo',
    exists (select 1 from public.movement_deletions where movement_snapshot->>'id' = pg_temp.u('1000000000a1')::text
             and note = 'Reemplazo por edición de pago a proveedor'), null);
end $c10$;
-- 10e · idempotente: repetir con el viejo ya borrado no hace nada
do $c10e$
declare r jsonb;
begin
  perform pg_temp.como('owner');
  r := public.terminar_reemplazo_pago(pg_temp.u('1000000000a1'), pg_temp.u('1000000000b1'));
  perform pg_temp.fin();
  perform pg_temp.ok('10e repetir: «sin_viejo» con el nuevo a la vista, sin error', r->>'estado' = 'sin_viejo' and (r->>'nuevo_esta')::boolean, r::text);
exception when others then perform pg_temp.fin(); perform pg_temp.ok('10e repetir', false, sqlerrm);
end $c10e$;

-- ── 11 · cajero: sin clave de gerencia no borra NI mueve la foto; con clave, sí ─────────────────────────────────────
do $c11$
declare r text := pg_temp.terminar('caj', '1000000000a3', '1000000000b3');
begin
  perform pg_temp.ok('11a cajero sin clave → No autorizado', r like 'error:%No autorizado%', r);
  perform pg_temp.ok('11b … y nada cambió (viejo vivo, foto en el viejo)',
    pg_temp.existe('1000000000a3') and pg_temp.foto_en('2000000000a3') = pg_temp.u('1000000000a3'), null);
  r := pg_temp.terminar('caj', '1000000000a7', '1000000000b7', true);
  perform pg_temp.ok('11c cajero con clave de gerencia → listo y la foto en el nuevo',
    r = 'ok' and not pg_temp.existe('1000000000a7') and pg_temp.foto_en('2000000000a7') = pg_temp.u('1000000000b7'), r);
end $c11$;

-- ── 12 · el nuevo no está → P0002 y el viejo NO se borra (el pago no desaparece) ───────────────────────────────────
do $c12$
declare r text;
begin
  begin
    delete from public.cash_movements where id = pg_temp.u('1000000000b4');   -- como dueño de la base: no pasa por el freno
  exception when others then perform pg_temp.ok('12 preparar (borrar el nuevo como dueño de la base)', false, sqlerrm);
  end;
  r := pg_temp.terminar('owner', '1000000000a4', '1000000000b4');
  perform pg_temp.ok('12a nuevo que falta → P0002', r like 'error:P0002%', r);
  perform pg_temp.ok('12b … viejo vivo y foto en el viejo', pg_temp.existe('1000000000a4') and pg_temp.foto_en('2000000000a4') = pg_temp.u('1000000000a4'), null);
end $c12$;

-- ── 13 · el «nuevo» no es el reemplazo (otro local, anterior, id ≠ client_op_id, no es pago a proveedor) → 22023 ───
do $c13$
declare r text; k text;
begin
  foreach k in array array['1000000000c1', '1000000000c3', '1000000000c4', '1000000000c6'] loop
    r := pg_temp.terminar('owner', '1000000000a6', k);
    perform pg_temp.ok('13 no es el reemplazo (' || k || ') → 22023 y nada cambió',
      r like 'error:22023%' and pg_temp.existe('1000000000a6') and pg_temp.foto_en('2000000000a6') = pg_temp.u('1000000000a6'), r);
  end loop;
end $c13$;

-- ── 16 · pago AJENO (otro proveedor, otro monto): no le pasa la foto ni borra el viejo ────────────────────────────
do $c16$
declare r text := pg_temp.terminar('owner', '1000000000a6', '1000000000c5');
begin
  perform pg_temp.ok('16 pago ajeno (otro proveedor y monto) → 22023, viejo vivo, foto en el viejo, nada anotado',
    r like 'error:22023%' and pg_temp.existe('1000000000a6') and pg_temp.foto_en('2000000000a6') = pg_temp.u('1000000000a6')
    and pg_temp.par('1000000000c5') is null, r);
end $c16$;

-- ── 17 · un nuevo ya usado para terminar otro cambio no reemplaza a un segundo pago ──────────────────────────────
do $c17$
declare r text := pg_temp.terminar('owner', '1000000000a8', '1000000000b1');
begin
  perform pg_temp.ok('17 nuevo ya emparejado (por esta función) → 22023 y el segundo viejo sigue',
    r like 'error:22023%ya reemplazó%' and pg_temp.existe('1000000000a8')
    and pg_temp.par('1000000000b1') = pg_temp.u('1000000000a1'), r);
end $c17$;

-- ── 19 · reloj del aparato atrasado (el nuevo «nació» antes que el viejo) y otro monto: se termina igual ─────────
do $c19$
declare r text := pg_temp.terminar('owner', '1000000000a2', '1000000000c7');
begin
  perform pg_temp.ok('19 reloj atrasado + corrección de monto → listo y la foto en el nuevo',
    r = 'ok' and not pg_temp.existe('1000000000a2') and pg_temp.foto_en('2000000000b2') = pg_temp.u('1000000000c7'), r);
end $c19$;

-- ── 14 · saldo a favor vivo con origen en el viejo → SA379 (FASE 2b) y la foto NO se movió (se deshizo junto) ───────
do $c14$
declare r text := pg_temp.terminar('owner', '1000000000a5', '1000000000b5');
begin
  perform pg_temp.ok('14a saldo a favor vivo → SA379', r like 'error:SA379%', r);
  perform pg_temp.ok('14b … viejo vivo y foto en el viejo', pg_temp.existe('1000000000a5') and pg_temp.foto_en('2000000000a5') = pg_temp.u('1000000000a5'), null);
end $c14$;

-- ── 15 · permisos: manager de otro local no; anon no ejecuta ninguna de las dos funciones ──────────────────────────
do $c15$
declare r text;
begin
  r := pg_temp.terminar('mgr_otro', '1000000000a6', '1000000000b6');
  perform pg_temp.ok('15a manager de otro local → 42501 y nada cambió', r like 'error:42501%' and pg_temp.existe('1000000000a6'), r);
  r := pg_temp.llama('anon', format('select public.terminar_reemplazo_pago(%L::uuid, %L::uuid)', pg_temp.u('1000000000a6'), pg_temp.u('1000000000b6')));
  perform pg_temp.ok('15b anon no ejecuta terminar_reemplazo_pago', r like 'error:42501%', r);
  r := pg_temp.llama('anon', format('select public._cash_movement_ligado(%L::uuid)', pg_temp.u('1000000000e1')));
  perform pg_temp.ok('15c anon no ejecuta _cash_movement_ligado', r like 'error:42501%', r);
  perform pg_temp.ok('15d _cash_movement_ligado es SECURITY DEFINER con search_path fijo; el trigger es INVOKER',
    (select prosecdef and proconfig is not null from pg_proc where oid = to_regprocedure('public._cash_movement_ligado(uuid)'))
    and (select not prosecdef from pg_proc where oid = to_regprocedure('public._cash_movements_borrado_directo()')), null);
  perform pg_temp.ok('15e anon y public sin EXECUTE en las dos funciones nuevas',
    coalesce(not has_function_privilege('anon', to_regprocedure('public.terminar_reemplazo_pago(uuid,uuid,text,text)'), 'execute')
         and not has_function_privilege('anon', to_regprocedure('public._cash_movement_ligado(uuid)'), 'execute'), false), null);
end $c15$;

-- ── 20 · borrado directo por la API (385) ────────────────────────────────────────────────────────────────────────
do $c20$
declare r text;
begin
  r := pg_temp.borrar_directo('owner', '1000000000e1');
  perform pg_temp.ok('20a con foto → SA385 y sigue (foto enlazada)', r like 'error:SA385%' and pg_temp.existe('1000000000e1')
    and pg_temp.foto_en('2000000000e1') = pg_temp.u('1000000000e1'), r);
  r := pg_temp.borrar_directo('caj', '1000000000e2');
  perform pg_temp.ok('20b saldo a favor por sobrepago → SA379 (= FASE 2b)', r like 'error:SA379%' and pg_temp.existe('1000000000e2'), r);
  r := pg_temp.borrar_directo('mgr', '1000000000e3');
  perform pg_temp.ok('20c libro de inventario → SA385', r like 'error:SA385%' and pg_temp.existe('1000000000e3'), r);
  r := pg_temp.borrar_directo('mgr', '1000000000e4');
  perform pg_temp.ok('20d tarea de inventario → SA385', r like 'error:SA385%' and pg_temp.existe('1000000000e4'), r);
  r := pg_temp.borrar_directo('owner', '1000000000e5');
  perform pg_temp.ok('20e crédito aplicado activo → SA385', r like 'error:SA385%' and pg_temp.existe('1000000000e5'), r);
  r := pg_temp.borrar_directo('owner', '1000000000e6');
  perform pg_temp.ok('20f solo una aplicación reversada → se borra', r = 'ok' and not pg_temp.existe('1000000000e6'), r);
  r := pg_temp.borrar_directo('owner', '1000000000e7');
  perform pg_temp.ok('20g nota de crédito con origen (no sobrepago) → se borra (como la cascada, no frena)', r = 'ok' and not pg_temp.existe('1000000000e7'), r);
  r := pg_temp.borrar_directo('caj', '1000000000e9');
  perform pg_temp.ok('20h sin nada ligado → se borra (cajero)', r = 'ok' and not pg_temp.existe('1000000000e9'), r);
end $c20$;

-- ── 21 · lo de siempre sigue igual: cascada, reemplazo atómico, borrados del cierre (071) y el dueño de la base ────
do $c21$
declare r text;
begin
  r := pg_temp.llama('owner', format('select public.delete_movement_cascade(%L::uuid, %L)', pg_temp.u('1000000000e8'), 'prueba 241'));
  perform pg_temp.ok('21a la cascada borra un pago CON foto (no pasa por el freno)', r = 'ok' and not pg_temp.existe('1000000000e8'), r);
  r := pg_temp.llama('owner', format('select public.reemplazar_pago_caja(%L::uuid, %L::jsonb)', pg_temp.u('1000000000e3'),
    jsonb_build_object('id', pg_temp.u('1000000000f3'), 'amount_crc', 9000, 'amount_usd', 0, 'method', 'Efectivo', 'caja_origen', 'Caja Proveedores',
                       'supplier_id', pg_temp.u('prov'), 'supplier_name', 'Proveedor ficticio', 'session_id', pg_temp.u('ses'),
                       'description', 'pago ficticio cambiado', 'attachments', '[]'::jsonb, 'subcategory', 'Proveedor mercadería')));
  perform pg_temp.ok('21b reemplazar_pago_caja (238) cambia un pago con libro (no pasa por el freno)',
    r = 'ok' and not pg_temp.existe('1000000000e3') and pg_temp.existe('1000000000f3'), r);
  r := pg_temp.terminar('owner', '1000000000a9', '1000000000f3');
  perform pg_temp.ok('18 nuevo ya emparejado por reemplazar_pago_caja → 22023 y el viejo sigue',
    r like 'error:22023%ya reemplazó%' and pg_temp.existe('1000000000a9'), r);
  r := pg_temp.llama('caj', $q$delete from public.cash_movements where location_id = 'prueba-241' and subcategory = 'Ventas cierre' and description like '%2026-12-02'$q$)
    || pg_temp.llama('caj', $q$delete from public.cash_movements where location_id = 'prueba-241' and description = 'Retiro dueños a banco 2026-12-02'$q$)
    || pg_temp.llama('caj', $q$delete from public.cash_movements where location_id = 'prueba-241' and subcategory = 'Ajuste de cierre' and description like 'Ajuste de cierre 2026-12-02%'$q$);
  perform pg_temp.ok('21c los borrados del cierre (mismos DELETE que la 071, como cajero) siguen andando',
    r = 'okokok' and not exists (select 1 from public.cash_movements where location_id = 'prueba-241' and description like '%2026-12-02%'), r);
  begin
    delete from public.cash_movements where id = pg_temp.u('1000000000e1');   -- como dueño de la base (service_role / postgres)
    perform pg_temp.ok('21d el dueño de la base no pasa por el freno', not pg_temp.existe('1000000000e1'), null);
  exception when others then perform pg_temp.ok('21d el dueño de la base no pasa por el freno', false, sqlerrm);
  end;
end $c21$;

-- ── 30 · volumen parecido a prod (~2.900 movimientos, ~830 fotos): costo del freno en un borrado de 300 filas ───────
do $c30$
declare t0 timestamptz; ms_borrado numeric; r text; n_frenadas int;
begin
  insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency, description,
                                     supplier_id, supplier_name, method, caja_origen, subcategory, status, location_id, created_at)
  select gen_random_uuid(), null, c.ses, c.owner_id, case when g <= 900 then 'egreso_mercaderia' else 'egreso_operativo' end,
         1000 + g, 0, 'CRC', 'volumen 241 ' || g, c.prov, 'Proveedor ficticio', 'Efectivo', 'Caja Proveedores',
         case when g <= 900 then 'Proveedor mercadería' else 'volumen 241' end, 'aprobado', c.loc, '2026-11-01 10:00-06'::timestamptz + g * interval '10 minutes'
    from _c241 c, generate_series(1, 2900) g;
  insert into public.documents (image_path, tipo, estado, linked_movement_id, created_by)
  select 'prueba-241/vol-' || m.id || '.jpg', 'factura', 'procesado', m.id, pg_temp.u('owner')
    from public.cash_movements m where m.location_id = 'prueba-241' and m.description like 'volumen 241 %' and m.movement_type = 'egreso_mercaderia' limit 830;
  t0 := clock_timestamp();
  r := pg_temp.llama('owner', $q$delete from public.cash_movements where location_id = 'prueba-241' and subcategory = 'volumen 241'
                              and description in (select 'volumen 241 ' || g from generate_series(1001, 1300) g)$q$);
  ms_borrado := round(extract(epoch from clock_timestamp() - t0) * 1000, 1);
  perform pg_temp.ok('30a borrado directo de 300 filas sin nada ligado con ~2.900 movimientos y ~830 fotos: anda',
    r = 'ok' and (select count(*) from public.cash_movements where location_id = 'prueba-241' and subcategory = 'volumen 241') = 1700,
    r || ' · ' || ms_borrado || ' ms');
  r := pg_temp.llama('owner', $q$delete from public.cash_movements where location_id = 'prueba-241' and description like 'volumen 241 %'$q$);
  select count(*) into n_frenadas from public.cash_movements where location_id = 'prueba-241' and description like 'volumen 241 %';
  perform pg_temp.ok('30b un borrado masivo que incluye UNA fila con foto se frena entero (todo o nada)',
    r like 'error:SA385%' and n_frenadas = 2600, r || ' · quedan ' || n_frenadas);
end $c30$;

-- ── 90 · vuelta atrás: saca las cuatro piezas; re-correrla se para ───────────────────────────────────────────────
do $c90$
declare v_ok boolean; v_err text;
begin
  begin
    execute (select v from _t241 where k = 'rb241');
    v_ok := to_regprocedure('public.terminar_reemplazo_pago(uuid,uuid,text,text)') is null
        and to_regprocedure('public._cash_movement_ligado(uuid)') is null
        and to_regprocedure('public._cash_movements_borrado_directo()') is null
        and not exists (select 1 from pg_trigger where tgname = 'trg_cash_movements_borrado_directo')
        and to_regclass('public.cash_reemplazo_pares') is not null;   -- con pares anotados (10, 11c, 19) el rastro se conserva
    begin execute (select v from _t241 where k = 'rb241'); v_err := 'corrió';
    exception when others then v_err := sqlerrm; end;
    raise exception 'deshacer-90';
  exception when others then if sqlerrm <> 'deshacer-90' then v_err := 'inesperado: ' || sqlerrm; v_ok := false; end if;
  end;
  perform pg_temp.ok('90a la vuelta atrás saca trigger y funciones y conserva el rastro de pares con filas', v_ok, null);
  perform pg_temp.ok('90b re-correr la vuelta atrás se para', v_err like '241_rollback: la 241 no está entera%', v_err);
end $c90$;

select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS' end
       || coalesce(' · FALLAN: ' || string_agg(caso || ' [' || coalesce(detalle, '') || ']', ' | ') filter (where not ok), '')
       || coalesce(' · ' || string_agg(caso || ' [' || detalle || ']', ' | ') filter (where caso like '30a%'), '') as resumen
  from _r241;
rollback;
