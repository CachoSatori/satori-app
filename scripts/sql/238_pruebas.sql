-- 238_pruebas · G-027: editar un pago no deja huérfana su foto (377) y no se borra ni se cambia el pago que originó un
-- saldo a favor vivo (379); salida del dueño anular_saldo_favor_de_pago; delete_supplier_credit no borra un saldo por
-- sobrepago con origen vivo (380) (mig 238). Casos X1–X7: los del verificador independiente del PR #486.
-- Transacción que termina en ROLLBACK: no deja nada. LOCAL FICTICIO ('prueba-238'), usuarios, proveedor, fotos, saldos a
-- favor y montos inventados (correo sin dominio real, clave ficticia). Corre en STAGING (ref hwiatgic…) o en un Postgres
-- local descartable (con --local). Nunca contra PROD.
-- Se arma y se corre con scripts/sql/238_pruebas.py. MARCADORES (los llena el .py): preludio (vacío en staging; con
-- --local, la 200/202/206 como en prod) · la 238 (rota a propósito con --mutar; vacía con --mutar viejas) · la 238 y su
-- vuelta atrás como texto (casos 01, 02, 90–93).
begin;
-- @@preludio@@
create temp table _r238 (n serial, caso text, ok boolean, detalle text) on commit drop;
grant all on _r238 to public;
grant usage on sequence _r238_n_seq to public;
create temp table _t238 (k text primary key, v text) on commit drop;
insert into _t238 values ('m238', @@238_texto@@), ('rb238', @@238_rollback_texto@@);
grant select on _t238 to public;

-- ── utilidades ─────────────────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.ok(caso text, ok boolean, detalle text) returns void language sql as
$$ insert into _r238 (caso, ok, detalle) values ($1, coalesce($2, false), $3) $$;
create function pg_temp.md5f(f text) returns text language sql stable as
$$ select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc where oid = to_regprocedure(f) $$;

-- ── 01 · la guarda frena si los cuerpos vivos no son los de la 206 (subtransacción que se deshace) ──────────────────
do $c01$
declare v_err text;
begin
  begin
    execute $x$create or replace function public._reemplazo_pago_coincide(m public.cash_movements, d jsonb) returns boolean
      language sql immutable set search_path = public, pg_temp as $c$ select false $c$$x$;
    begin
      execute (select v from _t238 where k = 'm238');
      v_err := 'corrió';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'deshacer-01';
  exception when others then
    if sqlerrm <> 'deshacer-01' then v_err := 'inesperado: ' || sqlerrm; end if;
  end;
  perform pg_temp.ok('01 guarda: cuerpos que no son los de la 206 → se para', v_err like '238: los cuerpos en la base no son los de la 206%', v_err);
end
$c01$;

-- ── 01b · la guarda frena si delete_supplier_credit no es el de la 069 (subtransacción que se deshace) ───────────────
do $c01b$
declare v_err text;
begin
  begin
    execute $x$create or replace function public.delete_supplier_credit(p_credit_id uuid, p_note text) returns void
      language plpgsql security definer set search_path = public as $c$ begin null; end $c$$x$;
    begin
      execute (select v from _t238 where k = 'm238');
      v_err := 'corrió';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'deshacer-01b';
  exception when others then
    if sqlerrm <> 'deshacer-01b' then v_err := 'inesperado: ' || sqlerrm; end if;
  end;
  perform pg_temp.ok('01b guarda: delete_supplier_credit que no es el de la 069 → se para', v_err like '238: delete_supplier_credit en la base no es el de la 069%', v_err);
end
$c01b$;

-- ══════════════════════════════════════ la 238 ══════════════════════════════════════
-- @@238@@

-- ── 94 · vuelta atrás con el rastro VACÍO: saca también la tabla (subtransacción que se deshace) ────────────────────
do $c94$
declare v_err text := null; v_t boolean; v_f boolean;
begin
  begin
    execute (select v from _t238 where k = 'rb238');
    v_t := to_regclass('public.supplier_credit_anulaciones') is null;
    v_f := to_regprocedure('public._supplier_credit_anulaciones_inmutable()') is null;
    raise exception 'deshacer-94';
  exception when others then
    if sqlerrm <> 'deshacer-94' then v_err := sqlerrm; end if;
  end;
  perform pg_temp.ok('94 vuelta atrás con el rastro vacío → saca la tabla y su trigger', v_err is null and v_t and v_f, coalesce(v_err, 'quedó algo'));
end
$c94$;

-- ── Datos ficticios ──────────────────────────────────────────────────────────────────────────────────────────────
create temp table _c238 on commit drop as
select '00000000-0000-4000-8238-0000000000b1'::uuid as owner_id,
       '00000000-0000-4000-8238-0000000000a1'::uuid as mgr,
       '00000000-0000-4000-8238-0000000000c1'::uuid as caj,
       '00000000-0000-4000-8238-0000000000f1'::uuid as prov,
       '00000000-0000-4000-8238-000000000051'::uuid as ses,
       '00000000-0000-4000-8238-000000000061'::uuid as ing,
       '00000000-0000-4000-8238-000000000071'::uuid as fc1,
       'prueba-238'::text as loc;
grant select on _c238 to public;
create function pg_temp.u(k text) returns uuid language sql stable as $$
  select case k when 'owner' then owner_id when 'mgr' then mgr when 'caj' then caj when 'prov' then prov when 'ses' then ses
                when 'ing' then ing when 'fc1' then fc1
                else ('00000000-0000-4000-8238-' || k)::uuid end from _c238 $$;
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
-- Corre un SQL como un rol y DEJA lo que hizo: 'ok' · 'rechazo' (42501) · 'error:<sqlstate> <mensaje>'.
create function pg_temp.llama(k text, q text) returns text language plpgsql as $$
declare r text := 'ok';
begin
  perform pg_temp.como(k);
  begin
    execute q;
  exception
    when insufficient_privilege then r := 'rechazo ' || sqlerrm;
    when others then r := 'error:' || sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.fin();
  return r;
end $$;
-- Pago nuevo de un reemplazo (mismo turno, mismo proveedor, efectivo).
create function pg_temp.nuevo(k text, monto numeric) returns jsonb language sql stable as $$
  select jsonb_build_object('id', pg_temp.u(k), 'amount_crc', monto, 'amount_usd', 0, 'method', 'Efectivo',
                            'caja_origen', 'Caja Proveedores', 'supplier_id', pg_temp.u('prov'), 'supplier_name', 'Proveedor A',
                            'session_id', pg_temp.u('ses'), 'description', 'pago ficticio cambiado', 'attachments', '[]'::jsonb,
                            'subcategory', 'Proveedor mercadería') $$;
create function pg_temp.reemplazar(k text, viejo text, nuevo text, monto numeric) returns text language sql as $$
  select pg_temp.llama(k, format('select public.reemplazar_pago_caja(%L::uuid, %L::jsonb)', pg_temp.u(viejo), pg_temp.nuevo(nuevo, monto))) $$;
create function pg_temp.borrar(k text, mov text) returns text language sql as $$
  select pg_temp.llama(k, format('select public.delete_movement_cascade(%L::uuid, %L)', pg_temp.u(mov), 'prueba 238')) $$;
-- Lecturas del rastro por SQL dinámico: con la mutación «viejas» la tabla no existe y el caso cae (no aborta la batería).
create function pg_temp.rastro(cond text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from public.supplier_credit_anulaciones a where ' || cond into n;
  return n;
exception when others then return -1;
end $$;
create function pg_temp.existe(mov text) returns boolean language sql stable as $$
  select exists (select 1 from public.cash_movements where id = pg_temp.u(mov)) $$;

insert into public.locations (id, name, is_active) values ('prueba-238', 'Local de prueba 238', false) on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select x, '{"full_name":"Ficticio 238"}'::jsonb from _c238 c, unnest(array[c.owner_id, c.mgr, c.caj]) x;
insert into public.profiles (id, full_name) select x, 'Ficticio 238' from _c238 c, unnest(array[c.owner_id, c.mgr, c.caj]) x
  on conflict (id) do nothing;
update auth.users u set email = 'gerente-238-ficticio',
       encrypted_password = extensions.crypt('clave-ficticia-238', extensions.gen_salt('bf')) from _c238 c where u.id = c.mgr;
update public.profiles p set role = 'owner'::public.user_role,   is_active = true from _c238 c where p.id = c.owner_id;
update public.profiles p set role = 'manager'::public.user_role, is_active = true from _c238 c where p.id = c.mgr;
update public.profiles p set role = 'cajero'::public.user_role,  is_active = true from _c238 c where p.id = c.caj;
insert into public.profile_locations (profile_id, location_id) select mgr, loc from _c238;
insert into public.profile_locations (profile_id, location_id) select caj, loc from _c238;
insert into public.suppliers (id, name) select prov, 'Proveedor A ficticio 238' from _c238;
insert into public.cash_sessions (id, session_date, opened_by, status, initial_service_crc, initial_suppliers_crc, location_id)
select ses, date '2026-12-01', owner_id, 'open', 0, 0, loc from _c238;
-- Pagos viejos: 1000000000a1…a9 (uno por caso). F7 = factura pendiente donde se aplica el saldo a favor K7.
insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency,
                                   description, supplier_id, supplier_name, method, caja_origen, subcategory, status, location_id, created_at)
select v.id, v.id, c.ses, c.owner_id, 'egreso_mercaderia', 10000, 0, 'CRC', 'pago ficticio viejo', c.prov, 'Proveedor A',
       'Efectivo', 'Caja Proveedores', 'Proveedor mercadería', 'aprobado', c.loc, '2026-12-01 10:00-06'
  from _c238 c, lateral (select ('00000000-0000-4000-8238-1000000000a' || g)::uuid id from generate_series(1, 9) g) v;
insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency,
                                   description, supplier_id, supplier_name, method, caja_origen, subcategory, status, location_id, created_at)
select pg_temp.u('1000000000f7'), pg_temp.u('1000000000f7'), c.ses, c.owner_id, 'egreso_mercaderia', 8000, 0, 'CRC', 'factura ficticia',
       c.prov, 'Proveedor A', 'Transferencia', 'Banco', 'Proveedor mercadería', 'pendiente', c.loc, '2026-12-01 11:00-06'
  from _c238 c;
-- Fotos de la Bandeja: D1a y D1b enlazadas a A1; D2 enlazada a A2 y citada por el libro viejo; D6 enlazada a A6.
insert into public.documents (id, image_path, tipo, estado, linked_movement_id, created_by)
select pg_temp.u(d), 'prueba-238/' || d || '.jpg', 'factura', 'procesado', pg_temp.u(m), pg_temp.u('owner')
  from (values ('2000000000d1', '1000000000a1'), ('2000000000d2', '1000000000a1'), ('2000000000d3', '1000000000a2'),
               ('2000000000d6', '1000000000a6')) x(d, m);
-- Lo confirmado por una persona: 2 líneas de foto en D1a y 2 en D2.
insert into public.inv_foto_lineas (location_id, document_id, indice, item, destino, cuenta_pl, por, rol)
select 'prueba-238', pg_temp.u(d), 0, i, 'cuenta', (select id from public.pl_cuentas order by id limit 1), pg_temp.u('owner'), 'owner'
  from (values ('2000000000d1'), ('2000000000d3')) x(d), generate_series(0, 1) i;
-- El cruce guardado de una FE con la foto D1a.
insert into public.fe_comprobantes (id, location_id, clave, tipo, moneda, xml_path, xml_sha256, estado_parseo, fuente, total_comprobante)
select fc1, loc, repeat('8', 50), 'factura', 'CRC', 'prueba-238/fc1.xml', repeat('a', 64), 'ok', 'prueba-238', 10000 from _c238;
insert into public.fe_cruces (comprobante_id, location_id, document_id, decision, estado, resuelto_por, resuelto_rol)
select fc1, loc, pg_temp.u('2000000000d1'), 'elegir', 'conciliada', owner_id, 'owner' from _c238;
-- El libro viejo cita D2 (inventory_movements del pago A2): con la 206 la fase 8 la borraba con sus líneas.
insert into public.ingredients (id, name, unit, current_stock, min_stock, cost_per_unit)
select ing, 'Ingrediente de prueba 238', 'kg', 10, 1, 100 from _c238;
insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit, unit_cost, notes, cash_movement_id, document_id)
select ing, 'purchase', 1, 'kg', 100, 'prueba 238', pg_temp.u('1000000000a2'), pg_temp.u('2000000000d3') from _c238;
-- Saldos a favor: K6 sobrepago de A6 (vivo, sin aplicaciones) · K7 sobrepago de A7 ya aplicado a F7 · K8 nota de
-- crédito con origen A8 (no es sobrepago: no frena) · K9 sobrepago de A9 (para el no-owner y la nota).
insert into public.supplier_credits (id, supplier_id, origin, amount_crc, fecha_origen, motivo, referencia, source_movement_id, created_by)
select pg_temp.u(k), c.prov, o, 5000, date '2026-12-01', 'prueba 238', 'REF-238', pg_temp.u(m), c.owner_id
  from _c238 c, (values ('3000000000c6', 'sobrepago', '1000000000a6'), ('3000000000c7', 'sobrepago', '1000000000a7'),
                        ('3000000000c8', 'nota_credito', '1000000000a8'), ('3000000000c9', 'sobrepago', '1000000000a9')) x(k, o, m);
insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by, client_op_id)
select pg_temp.u('3000000000c7'), pg_temp.u('1000000000f7'), 3000, owner_id, gen_random_uuid() from _c238;
-- Casos X (verificador): pagos E1–E5. E1 origen de KE1 (con 1 aplicación REVERSADA, X2) · E2 con foto DE2 sin libro (X3)
-- · E3 con libro que cita DE4, y DE4 enlazada al pago vivo E4 (X4) · E5 con 2 fotos y el saldo a favor vivo KE5 (X5).
-- KD0 sobrepago sin origen (su pago ya no está, X1c) · KE6 nota de crédito con origen vivo A7 (X1d).
insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency,
                                   description, supplier_id, supplier_name, method, caja_origen, subcategory, status, location_id, created_at)
select v.id, v.id, c.ses, c.owner_id, 'egreso_mercaderia', 10000, 0, 'CRC', 'pago ficticio viejo', c.prov, 'Proveedor A',
       'Efectivo', 'Caja Proveedores', 'Proveedor mercadería', 'aprobado', c.loc, '2026-12-01 10:00-06'
  from _c238 c, lateral (select ('00000000-0000-4000-8238-1000000000e' || g)::uuid id from generate_series(1, 5) g) v;
insert into public.documents (id, image_path, tipo, estado, linked_movement_id, created_by)
select pg_temp.u(d), 'prueba-238/' || d || '.jpg', 'factura', 'procesado', pg_temp.u(m), pg_temp.u('owner')
  from (values ('2000000000e2', '1000000000e2'), ('2000000000e4', '1000000000e4'),
               ('2000000000e5', '1000000000e5'), ('2000000000e6', '1000000000e5')) x(d, m);
insert into public.inventory_movements (ingredient_id, movement_type, qty_delta, unit, unit_cost, notes, cash_movement_id, document_id)
select ing, 'purchase', 1, 'kg', 100, 'prueba 238', pg_temp.u('1000000000e3'), pg_temp.u('2000000000e4') from _c238;
insert into public.supplier_credits (id, supplier_id, origin, amount_crc, fecha_origen, motivo, referencia, source_movement_id, created_by)
select pg_temp.u(k), c.prov, o, 5000, date '2026-12-01', 'prueba 238', 'REF-238', case when m = '' then null else pg_temp.u(m) end, c.owner_id
  from _c238 c, (values ('3000000000e1', 'sobrepago', '1000000000e1'), ('3000000000e5', 'sobrepago', '1000000000e5'),
                        ('3000000000d0', 'sobrepago', ''), ('3000000000e6', 'nota_credito', '1000000000a7')) x(k, o, m);
insert into public.credit_applications (credit_id, applied_to_movement_id, amount_applied, applied_by, client_op_id)
select pg_temp.u('3000000000e1'), pg_temp.u('1000000000f7'), 1000, owner_id, gen_random_uuid() from _c238;
update public.credit_applications set reversed = true where credit_id = pg_temp.u('3000000000e1');

-- ── 02 · la guarda frena si ya está aplicada (re-correr la 238 no toca nada) ─────────────────────────────────────────
do $c02$
declare v_err text;
begin
  begin
    begin
      execute (select v from _t238 where k = 'm238');
      v_err := 'corrió';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'deshacer-02';   -- si corrió (no debía), se deshace: no cambia lo que prueban los casos siguientes
  exception when others then
    if sqlerrm <> 'deshacer-02' then v_err := 'inesperado: ' || sqlerrm; end if;
  end;
  perform pg_temp.ok('02 guarda: re-correr la 238 → «ya aplicada», sin tocar nada', v_err like '238: ya aplicada%', v_err);
end
$c02$;

-- ── 04 · delete_supplier_credit sigue con los mismos atributos y grants (069 / 053) ─────────────────────────────────
do $c04$
declare v text;
begin
  select format('secdef=%s config=%s anon=%s auth=%s', p.prosecdef, p.proconfig,
                has_function_privilege('anon', p.oid, 'execute'), has_function_privilege('authenticated', p.oid, 'execute'))
    into v from pg_proc p where p.oid = to_regprocedure('public.delete_supplier_credit(uuid,text)');
  perform pg_temp.ok('04 delete_supplier_credit: SECURITY DEFINER, search_path=public, anon no ejecuta, authenticated sí',
    v = 'secdef=t config={search_path=public} anon=f auth=t', v);
end
$c04$;

-- ── 03 · permisos de ejecución ───────────────────────────────────────────────────────────────────────────────────
do $c03$
begin
  perform pg_temp.ok('03 anon no ejecuta anular_saldo_favor_de_pago; authenticated sí',
    to_regprocedure('public.anular_saldo_favor_de_pago(uuid,text)') is not null
    and not has_function_privilege('anon', 'public.anular_saldo_favor_de_pago(uuid,text)', 'execute')
    and has_function_privilege('authenticated', 'public.anular_saldo_favor_de_pago(uuid,text)', 'execute'),
    coalesce(to_regprocedure('public.anular_saldo_favor_de_pago(uuid,text)')::text, 'no existe'));
end
$c03$;

-- ── 10 · 377: reemplazar A1→B1 (con 2 fotos, 2 líneas confirmadas y el cruce de una FE) ─────────────────────────────
do $c10$
declare r text;
begin
  r := pg_temp.reemplazar('owner', '1000000000a1', '1000000000b1', 10500);
  perform pg_temp.ok('10 reemplazar A1→B1 (con foto) → listo', r = 'ok' and not pg_temp.existe('1000000000a1') and pg_temp.existe('1000000000b1'), r);
  perform pg_temp.ok('10a la foto D1a existe y quedó enlazada al pago nuevo B1',
    (select linked_movement_id from public.documents where id = pg_temp.u('2000000000d1')) is not distinct from pg_temp.u('1000000000b1'),
    coalesce((select coalesce(linked_movement_id::text, 'sin vínculo') from public.documents where id = pg_temp.u('2000000000d1')), 'borrada'));
  perform pg_temp.ok('10b TODAS las fotos del viejo pasan al nuevo (D1b también)',
    (select linked_movement_id from public.documents where id = pg_temp.u('2000000000d2')) is not distinct from pg_temp.u('1000000000b1'),
    coalesce((select coalesce(linked_movement_id::text, 'sin vínculo') from public.documents where id = pg_temp.u('2000000000d2')), 'borrada'));
  perform pg_temp.ok('10c las 2 líneas confirmadas de la foto siguen',
    (select count(*) from public.inv_foto_lineas where document_id = pg_temp.u('2000000000d1')) = 2,
    (select count(*) from public.inv_foto_lineas where document_id = pg_temp.u('2000000000d1'))::text);
  perform pg_temp.ok('10d el cruce de la FE sigue con su foto',
    (select document_id from public.fe_cruces where comprobante_id = pg_temp.u('fc1') and vigente) is not distinct from pg_temp.u('2000000000d1'),
    coalesce((select document_id::text from public.fe_cruces where comprobante_id = pg_temp.u('fc1') and vigente), 'null'));
  perform pg_temp.ok('10e el borrado del viejo quedó en la auditoría con la nota de reemplazo',
    exists (select 1 from public.movement_deletions d where d.movement_snapshot->>'id' = pg_temp.u('1000000000a1')::text
                                                     and d.note = 'Reemplazo por edición de pago a proveedor'), null);
end
$c10$;

-- ── 11 · 377: reemplazar A2→B2 cuando el libro viejo cita la foto (con la 206 la fase 8 la borraba) ───────────────────
do $c11$
declare r text;
begin
  r := pg_temp.reemplazar('owner', '1000000000a2', '1000000000b2', 10000);
  perform pg_temp.ok('11 reemplazar A2→B2 → listo', r = 'ok' and not pg_temp.existe('1000000000a2'), r);
  perform pg_temp.ok('11a la foto citada por el libro viejo NO se borra y queda enlazada a B2',
    (select linked_movement_id from public.documents where id = pg_temp.u('2000000000d3')) is not distinct from pg_temp.u('1000000000b2'),
    coalesce((select coalesce(linked_movement_id::text, 'sin vínculo') from public.documents where id = pg_temp.u('2000000000d3')), 'borrada'));
  perform pg_temp.ok('11b sus 2 líneas confirmadas siguen',
    (select count(*) from public.inv_foto_lineas where document_id = pg_temp.u('2000000000d3')) = 2,
    (select count(*) from public.inv_foto_lineas where document_id = pg_temp.u('2000000000d3'))::text);
  perform pg_temp.ok('11c el libro viejo del pago viejo se borra como siempre',
    not exists (select 1 from public.inventory_movements where cash_movement_id = pg_temp.u('1000000000a2')), null);
end
$c11$;

-- ── 12 · camino normal sin foto ni saldo a favor: igual que antes ─────────────────────────────────────────────────
do $c12$
declare r text;
begin
  r := pg_temp.reemplazar('owner', '1000000000a3', '1000000000b3', 9000);
  perform pg_temp.ok('12 reemplazar sin foto → listo, el nuevo con el monto nuevo y el viejo borrado',
    r = 'ok' and not pg_temp.existe('1000000000a3')
    and (select amount_crc from public.cash_movements where id = pg_temp.u('1000000000b3')) = 9000, r);
  r := pg_temp.borrar('owner', '1000000000a4');
  perform pg_temp.ok('12a borrar un pago sin saldo a favor (owner) → se borra con auditoría',
    r = 'ok' and not pg_temp.existe('1000000000a4')
    and exists (select 1 from public.movement_deletions d where d.movement_snapshot->>'id' = pg_temp.u('1000000000a4')::text and d.note = 'prueba 238'), r);
  r := pg_temp.llama('caj', format('select public.delete_movement_cascade(%L::uuid, %L, %L, %L)', pg_temp.u('1000000000a5'), 'prueba 238',
                                   'gerente-238-ficticio', 'clave-ficticia-238'));
  perform pg_temp.ok('12b cajero con la clave de gerencia borra un pago sin saldo a favor', r = 'ok' and not pg_temp.existe('1000000000a5'), r);
  r := pg_temp.borrar('caj', '1000000000a9');
  perform pg_temp.ok('12c cajero sin clave sigue sin poder borrar (antes que el saldo a favor)', r like '%No autorizado para borrar movimientos%' and pg_temp.existe('1000000000a9'), r);
  r := pg_temp.borrar('owner', '1000000000a8');
  perform pg_temp.ok('12d una NOTA DE CRÉDITO con origen en el pago no frena el borrado (solo el sobrepago)', r = 'ok' and not pg_temp.existe('1000000000a8'), r);
end
$c12$;

-- ── 20–21 · 379: el pago A6 originó un saldo a favor vivo (₡5.000) ─────────────────────────────────────────────────
do $c20$
declare r text;
begin
  r := pg_temp.borrar('owner', '1000000000a6');
  perform pg_temp.ok('20 borrar A6 (origen de un saldo a favor vivo) → se niega con SA379 y el mensaje para el personal',
    r like 'error:SA379 Este pago generó un saldo a favor del proveedor (₡5.000) que sigue vivo.%pedile al dueño que anule el saldo a favor%', r);
  perform pg_temp.ok('20a A6 sigue y el saldo a favor sigue con su origen',
    pg_temp.existe('1000000000a6') and (select source_movement_id from public.supplier_credits where id = pg_temp.u('3000000000c6')) = pg_temp.u('1000000000a6'), null);
  r := pg_temp.reemplazar('owner', '1000000000a6', '1000000000b6', 10000);
  perform pg_temp.ok('21 reemplazar A6 → se niega con el mismo mensaje', r like 'error:SA379 Este pago generó un saldo a favor del proveedor (₡5.000) que sigue vivo.%', r);
  perform pg_temp.ok('21a nada cambió: A6 sigue, B6 no se creó, la foto D6 sigue enlazada a A6',
    pg_temp.existe('1000000000a6') and not pg_temp.existe('1000000000b6')
    and (select linked_movement_id from public.documents where id = pg_temp.u('2000000000d6')) = pg_temp.u('1000000000a6'), null);
  r := pg_temp.llama('caj', format('select public.delete_movement_cascade(%L::uuid, %L, %L, %L)', pg_temp.u('1000000000a6'), 'prueba 238',
                                   'gerente-238-ficticio', 'clave-ficticia-238'));
  perform pg_temp.ok('21b cajero con clave de gerencia → también se niega (SA379)', r like 'error:SA379 %' and pg_temp.existe('1000000000a6'), r);
end
$c20$;

-- ── 22 · 379 con el saldo ya usado en otra factura: se niega y el dueño tampoco lo anula ─────────────────────────────
do $c22$
declare r text;
begin
  r := pg_temp.borrar('owner', '1000000000a7');
  perform pg_temp.ok('22 borrar A7 (su saldo a favor ya se usó en F7) → se niega con «ya se usó»',
    r like 'error:SA379 Este pago generó un saldo a favor del proveedor que ya se usó en otra factura.%' and pg_temp.existe('1000000000a7'), r);
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c7'), 'prueba 238'));
  perform pg_temp.ok('22a el dueño no anula un saldo a favor con aplicaciones activas',
    r like 'error:22023 Este saldo a favor ya se usó en 1 factura(s)%'
    and exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000c7')), r);
end
$c22$;

-- ── 23–26 · la salida del dueño ───────────────────────────────────────────────────────────────────────────────────
do $c23$
declare r text;
begin
  r := pg_temp.llama('mgr', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c6'), 'prueba 238'));
  perform pg_temp.ok('23 el manager no puede usar la salida (42501)', r like 'rechazo Solo el dueño%', r);
  r := pg_temp.llama('caj', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c6'), 'prueba 238'));
  perform pg_temp.ok('23a el cajero no puede usar la salida (42501)', r like 'rechazo Solo el dueño%', r);
  perform pg_temp.ok('23b el saldo a favor sigue', exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000c6')), null);
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c6'), '   '));
  perform pg_temp.ok('24 sin nota → se niega (22023)', r like 'error:22023 La nota es obligatoria%', r);
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c8'), 'prueba 238'));
  perform pg_temp.ok('24a una nota de crédito no pasa por esta salida (22023)', r like 'error:22023 Esta salida es solo para un saldo a favor por sobrepago%', r);
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c6'), 'sobrepago cargado por error (prueba 238)'));
  perform pg_temp.ok('25 el dueño anula el saldo a favor de A6 con nota', r = 'ok'
    and not exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000c6')), r);
  perform pg_temp.ok('25a queda el rastro: nota, quién, rol, cuándo, origen y el saldo tal cual',
    pg_temp.rastro(format($q$a.credit_id = %L and a.source_movement_id = %L and a.nota = 'sobrepago cargado por error (prueba 238)'
                              and a.anulado_por = %L and a.anulado_rol = 'owner' and a.anulado_en is not null
                              and (a.credit_snapshot->>'amount_crc')::numeric = 5000$q$,
                          pg_temp.u('3000000000c6'), pg_temp.u('1000000000a6'), pg_temp.u('owner'))) = 1, null);
  r := pg_temp.borrar('owner', '1000000000a6');
  perform pg_temp.ok('26 recién ahí se puede borrar A6', r = 'ok' and not pg_temp.existe('1000000000a6'), r);
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c6'), 'otra vez'));
  perform pg_temp.ok('26a anular dos veces → «ya no existe» (P0002), sin segunda fila de rastro',
    r like 'error:P0002 %' and pg_temp.rastro(format('a.credit_id = %L', pg_temp.u('3000000000c6'))) = 1, r);
end
$c23$;

-- ── 27–28 · el rastro: solo inserción y lectura por rol ───────────────────────────────────────────────────────────
do $c27$
declare r text;
begin
  begin
    execute format('update public.supplier_credit_anulaciones set nota = %L where credit_id = %L', 'cambiada', pg_temp.u('3000000000c6'));
    r := 'cambió';
  exception when others then r := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.ok('27 el rastro no se edita (ni como dueño de la base)', r like '42501 BITACORA_INMUTABLE%', r);
  begin
    execute format('delete from public.supplier_credit_anulaciones where credit_id = %L', pg_temp.u('3000000000c6'));
    r := 'borró';
  exception when others then r := sqlstate || ' ' || sqlerrm;
  end;
  perform pg_temp.ok('27a el rastro no se borra', r like '42501 BITACORA_INMUTABLE%', r);
  perform pg_temp.como('caj');
  begin
    execute 'select count(*)::text from public.supplier_credit_anulaciones' into r;
  exception when others then r := 'error ' || sqlstate;
  end;
  perform pg_temp.fin();
  perform pg_temp.ok('28 el cajero no ve el rastro', r in ('0', 'error 42501'), r);
  perform pg_temp.como('owner');
  begin
    execute format('select count(*)::text from public.supplier_credit_anulaciones where credit_id = %L', pg_temp.u('3000000000c6')) into r;
  exception when others then r := 'error ' || sqlstate;
  end;
  perform pg_temp.fin();
  perform pg_temp.ok('28a el dueño ve el rastro', r = '1', r);
end
$c27$;

-- ── X1 · 380: delete_supplier_credit no borra un saldo por sobrepago con origen vivo (y lo demás, igual que la 069) ────
do $cx1$
declare r text;
begin
  r := pg_temp.llama('mgr', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000c9'), 'prueba 238'));
  perform pg_temp.ok('X1 el manager borra el saldo por sobrepago de A9 (origen vivo) → se niega con SA380 y manda a la salida del dueño',
    r like 'error:SA380 Este saldo a favor nació de un pago que sigue registrado%anular_saldo_favor_de_pago%'
    and exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000c9')), r);
  r := pg_temp.borrar('mgr', '1000000000a9');
  perform pg_temp.ok('X1 … y después el borrado del pago A9 sigue frenado por SA379', r like 'error:SA379 %' and pg_temp.existe('1000000000a9'), r);
  r := pg_temp.llama('owner', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000c9'), 'prueba 238'));
  perform pg_temp.ok('X1a el dueño tampoco lo borra por acá (SA380: usa la salida con rastro)',
    r like 'error:SA380 %' and exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000c9')), r);
  r := pg_temp.llama('mgr', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000c7'), 'prueba 238'));
  perform pg_temp.ok('X1b con aplicaciones activas: el mensaje de siempre (069), antes que el freno nuevo',
    r like 'error:P0001 El crédito tiene 1 aplicación(es) activa(s); no se puede borrar%', r);
  r := pg_temp.llama('mgr', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000d0'), 'prueba 238'));
  perform pg_temp.ok('X1c sobrepago SIN origen vivo: el manager lo borra como hoy',
    r = 'ok' and not exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000d0')), r);
  r := pg_temp.llama('mgr', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000e6'), 'prueba 238'));
  perform pg_temp.ok('X1d nota de crédito con origen vivo: el manager la borra como hoy',
    r = 'ok' and not exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000e6')), r);
  r := pg_temp.llama('mgr', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000c9'), '  '));
  perform pg_temp.ok('X1e sin nota: el mensaje de siempre (antes que el freno nuevo)', r like 'error:P0001 La nota de motivo es obligatoria%', r);
  r := pg_temp.llama('caj', format('select public.delete_supplier_credit(%L::uuid, %L)', pg_temp.u('3000000000c9'), 'prueba 238'));
  perform pg_temp.ok('X1f el cajero sigue sin poder', r like 'error:P0001 No autorizado para borrar créditos%', r);
end
$cx1$;

-- ── X2–X7 · casos del verificador ─────────────────────────────────────────────────────────────────────────────────
do $cx2$
declare r text;
begin
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000e1'), 'prueba 238 · X2'));
  perform pg_temp.ok('X2 el dueño anula un saldo con 1 aplicación REVERSADA → ok, y el rastro guarda esa aplicación',
    r = 'ok' and not exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000e1'))
    and pg_temp.rastro(format($q$a.credit_id = %L and jsonb_array_length(a.applications_snapshot) = 1
                                 and (a.applications_snapshot->0->>'reversed')::boolean$q$, pg_temp.u('3000000000e1'))) = 1, r);
  r := pg_temp.borrar('owner', '1000000000e2');
  perform pg_temp.ok('X3 borrado común de un pago con foto → la foto sobrevive sin vínculo (= 206)',
    r = 'ok' and not pg_temp.existe('1000000000e2')
    and exists (select 1 from public.documents where id = pg_temp.u('2000000000e2') and linked_movement_id is null), r);
  r := pg_temp.borrar('owner', '1000000000e3');
  perform pg_temp.ok('X4 borrado común cuyo libro cita una foto enlazada a OTRO pago vivo → la foto sobrevive con su vínculo',
    r = 'ok' and not pg_temp.existe('1000000000e3')
    and (select linked_movement_id from public.documents where id = pg_temp.u('2000000000e4')) is not distinct from pg_temp.u('1000000000e4'),
    coalesce(r || ' · ' || (select coalesce(linked_movement_id::text, 'sin vínculo') from public.documents where id = pg_temp.u('2000000000e4')), r || ' · borrada'));
  r := pg_temp.reemplazar('owner', '1000000000e5', '1000000000e7', 10000);
  perform pg_temp.ok('X5 reemplazo de un pago con 2 fotos y saldo vivo → SA379, nada cambia, las 2 fotos siguen con el viejo',
    r like 'error:SA379 %' and pg_temp.existe('1000000000e5') and not pg_temp.existe('1000000000e7')
    and (select count(*) from public.documents where id in (pg_temp.u('2000000000e5'), pg_temp.u('2000000000e6'))
                                                and linked_movement_id = pg_temp.u('1000000000e5')) = 2, r);
  r := pg_temp.llama('owner', format('select public.anular_saldo_favor_de_pago(%L::uuid, %L)', pg_temp.u('3000000000c9'), repeat('n', 501)));
  perform pg_temp.ok('X6 nota de 501 letras → 22023 y el saldo sigue',
    r like 'error:22023 La nota es obligatoria%' and exists (select 1 from public.supplier_credits where id = pg_temp.u('3000000000c9')), r);
  perform pg_temp.ok('X7 anon sin SELECT en el rastro; authenticated sin INSERT, UPDATE ni DELETE',
    case when to_regclass('public.supplier_credit_anulaciones') is null then false
         else not has_table_privilege('anon', 'public.supplier_credit_anulaciones', 'select')
              and not has_table_privilege('authenticated', 'public.supplier_credit_anulaciones', 'insert')
              and not has_table_privilege('authenticated', 'public.supplier_credit_anulaciones', 'update')
              and not has_table_privilege('authenticated', 'public.supplier_credit_anulaciones', 'delete') end,
    coalesce(to_regclass('public.supplier_credit_anulaciones')::text, 'no existe'));
end
$cx2$;

-- ── 90–93 · vuelta atrás (subtransacción que se deshace) ──────────────────────────────────────────────────────────
do $c90$
declare v_err text := null; v_r text; v_d text; v_f boolean; v_t boolean; v_s text; v_sc text;
begin
  begin
    execute (select v from _t238 where k = 'rb238');
    v_r := pg_temp.md5f('public.reemplazar_pago_caja(uuid,jsonb,text,text)');
    v_d := pg_temp.md5f('public.delete_movement_cascade(uuid,text,text,text)');
    v_s := pg_temp.md5f('public.delete_supplier_credit(uuid,text)');
    select md5(prosrc) || format(' secdef=%s config=%s anon=%s auth=%s', prosecdef, proconfig,
                                 has_function_privilege('anon', oid, 'execute'), has_function_privilege('authenticated', oid, 'execute'))
      into v_sc from pg_proc where oid = to_regprocedure('public.delete_supplier_credit(uuid,text)');
    v_f := to_regprocedure('public.anular_saldo_favor_de_pago(uuid,text)') is null;
    v_t := to_regclass('public.supplier_credit_anulaciones') is not null;
    raise exception 'deshacer-90';
  exception when others then
    if sqlerrm <> 'deshacer-90' then v_err := sqlerrm; end if;
  end;
  perform pg_temp.ok('90 la vuelta atrás deja las dos funciones EXACTAMENTE como la 206',
    v_err is null and v_r = '8545' || '6458e90e0f14c1fe3025a5ea8d1b' and v_d = 'bf0b1edac1b16784df9a30ccb752384d',
    coalesce(v_err, left(v_r, 8) || ' / ' || left(v_d, 8)));
  perform pg_temp.ok('91 la vuelta atrás saca anular_saldo_favor_de_pago', v_f, null);
  perform pg_temp.ok('95 la vuelta atrás deja delete_supplier_credit como la 069 (huella de la guarda)',
    v_err is null and v_s = 'b779d12b668250c12a1ea2ff3cd808a7', coalesce(v_err, left(v_s, 8)));
  perform pg_temp.ok('95a … byte a byte (md5 crudo de prosrc = prod y staging) y con los mismos atributos y grants',
    v_err is null and v_sc = '768fcc1b9f7f0501b7df8d55788c8f00 secdef=t config={search_path=public} anon=f auth=t',
    coalesce(v_err, v_sc));
  perform pg_temp.ok('92 con filas, la vuelta atrás CONSERVA el rastro', v_t, null);
  -- y otra vez la vuelta atrás encima de la vuelta atrás: la guarda la frena
  begin
    begin
      execute (select v from _t238 where k = 'rb238');
      execute (select v from _t238 where k = 'rb238');
      v_err := 'corrió dos veces';
    exception when others then v_err := sqlerrm;
    end;
    raise exception 'deshacer-93';
  exception when others then
    if sqlerrm <> 'deshacer-93' then v_err := 'inesperado: ' || sqlerrm; end if;
  end;
  perform pg_temp.ok('93 la vuelta atrás frena si los cuerpos no son los de la 238', v_err like '238_rollback: los cuerpos en la base no son los de la 238%', v_err);
end
$c90$;

select n, case when ok then 'ok' else 'FALLA' end as r, caso, case when not ok then left(detalle, 300) end as detalle from _r238 order by n;
select 'RESUMEN ' || count(*) filter (where ok) || '/' || count(*) || case when bool_and(ok) then ' TODO OK' else ' HAY FALLAS'
       || ' · caen: ' || string_agg(split_part(caso, ' ', 1), ', ' order by n) filter (where not ok) end from _r238;
rollback;
