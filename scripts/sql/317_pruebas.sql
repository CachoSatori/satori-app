-- 317_pruebas · La base no reabre ni descuenta un pago ya resuelto. UNA transacción que termina en un error que descarta todo.
-- Todo ficticio. Nunca prod. Se arma con scripts/sql/317_pruebas.py. Resultado: «317-OK …» o «317-FALLAN …».
begin;
create temp table _antes317 on commit drop as
  select p.oid::regprocedure::text f, md5(p.prosrc) h, p.proacl::text acl, p.prosecdef d, p.proconfig::text c, p.proowner o from pg_proc p where p.pronamespace = 'public'::regnamespace;
create temp table _t317 (k text primary key, v text) on commit drop;
insert into _t317 values ('m', @@317_texto@@), ('rb', @@317R_texto@@);
create temp table _r317 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r317 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create function pg_temp.corre(p_sql text) returns text language plpgsql as $f$ begin execute p_sql; return 'corrió'; exception when others then return sqlerrm; end $f$;
create function pg_temp.k(p text) returns uuid language sql immutable as $f$ select md5('p317|' || p)::uuid $f$;

-- G2 · con otro cuerpo en la base, se para (subtransacción que se deshace)
do $g2$ declare v text; begin
  begin
    execute $x$create or replace function public.apply_supplier_credit(p_credit_id uuid, p_movement_id uuid, p_amount numeric, p_client_op_id uuid)
      returns uuid language plpgsql security definer set search_path = public as 'begin return null; end'$x$;
    v := pg_temp.corre((select t.v from _t317 t where k = 'm'));
    raise exception 'deshacer';
  exception when others then if sqlerrm <> 'deshacer' then v := 'inesperado ' || sqlerrm; end if; end;
  perform pg_temp.r('G2 con otro cuerpo en la base se para', v like '317: las funciones no son las esperadas%', v);
end $g2$;

-- @@317@@

-- ── Datos ficticios ──
insert into public.locations (id, name) values ('p317a', 'Local Ficticio 317 A'), ('p317b', 'Local Ficticio 317 B');
insert into auth.users (id, email, encrypted_password, raw_user_meta_data)
  select pg_temp.k(x), 'ficticio-' || lower(x) || '@p317.test', extensions.crypt('ficticia-' || x, extensions.gen_salt('bf', 4)), json_build_object('full_name', 'Ficticio 317 ' || x)::jsonb
    from unnest(array['OW', 'MA', 'MB', 'CA', 'CO', 'SA', 'IN']) x;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('MA', 'manager', true), ('MB', 'manager', true), ('CA', 'cajero', true), ('CO', 'contador', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa)
 where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select pg_temp.k(x) from unnest(array['MA', 'MB', 'CA', 'SA']) x);
insert into public.profile_locations (profile_id, location_id, principal) values
  (pg_temp.k('MA'), 'p317a', true), (pg_temp.k('CA'), 'p317a', true), (pg_temp.k('SA'), 'p317a', true), (pg_temp.k('MB'), 'p317b', true);
insert into public.suppliers (id, name) values (pg_temp.k('P1'), 'Proveedor Ficticio 317 Uno'), (pg_temp.k('P2'), 'Proveedor Ficticio 317 Dos');
insert into public.cash_sessions (id, session_date, status, opened_by, location_id) values (pg_temp.k('S'), date '2026-01-05', 'open', pg_temp.k('OW'), 'p317a');

create function pg_temp.mov(p text, p_status text, p_metodo text default 'Transferencia') returns uuid language sql as $f$
  insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, amount_usd, currency, description, supplier_id, supplier_name, method, caja_origen, status, location_id, created_at, updated_at)
    values (pg_temp.k(p), pg_temp.k(p), pg_temp.k('S'), pg_temp.k('OW'), 'egreso_mercaderia', 1000, 0, 'CRC', 'Ficticio ' || p, pg_temp.k('P1'), 'Proveedor Ficticio 317 Uno',
      p_metodo, case p_metodo when 'Efectivo' then 'Caja Proveedores' else 'Banco' end, p_status, 'p317a', '2026-01-05 12:00-06', '2026-01-05 12:00-06') returning id $f$;
create function pg_temp.saldo(p text, p_monto numeric default 1000) returns uuid language sql as $f$
  insert into public.supplier_credits (id, supplier_id, origin, amount_crc, created_by) values (pg_temp.k(p), pg_temp.k('P1'), 'nota_credito', p_monto, pg_temp.k('OW')) returning id $f$;
create function pg_temp.fila(p text) returns text language sql as $f$ select m::text from public.cash_movements m where id = pg_temp.k(p) $f$;
create function pg_temp.est(p text) returns text language sql as $f$ select coalesce((select status from public.cash_movements where id = pg_temp.k(p)), 'no está') $f$;
create function pg_temp.usado(p text) returns numeric language sql as $f$ select coalesce(sum(amount_applied), 0) from public.credit_applications where credit_id = pg_temp.k(p) $f$;

-- como X; un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_quien text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; v_det text; begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_quien), 'role', 'authenticated')::text, true); set local role authenticated;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return jsonb_build_object('dio', r);
exception when others then
  get stacked diagnostics v_det = pg_exception_detail;
  reset role; perform set_config('request.jwt.claims', '', true); return jsonb_build_object('error', sqlstate || ':' || sqlerrm, 'detalle', v_det);
end $f$;
-- lo que la base ACEPTA da «paso», nunca null: con null, un rechazo esperado que no llega se perdería en un «and» (M1 del #668)
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p->>'error', 5), 'paso') $f$;
create function pg_temp.aplicar(p_quien text, p_saldo text, p_pago text, p_monto numeric, p_op text) returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('public.apply_supplier_credit(%L, %L, %s, %L)', pg_temp.k(p_saldo), pg_temp.k(p_pago), p_monto, pg_temp.k(p_op))) $f$;
create function pg_temp.cambiar(p_quien text, p_viejo text, p_nuevo text, p_mas jsonb default '{}', p_aut text default null) returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('public.reemplazar_pago_caja(%L, %L::jsonb, %L, %L)', pg_temp.k(p_viejo),
    jsonb_build_object('id', pg_temp.k(p_nuevo), 'session_id', pg_temp.k('S'), 'amount_crc', 1500, 'amount_usd', 0, 'method', 'Transferencia', 'caja_origen', 'Banco',
      'supplier_id', pg_temp.k('P1'), 'supplier_name', 'Proveedor Ficticio 317 Uno', 'description', 'Corregido', 'attachments', '[]'::jsonb) || p_mas,
    'ficticio-' || lower(p_aut) || '@p317.test', 'ficticia-' || p_aut)) $f$;

-- ── A · apply_supplier_credit ──
do $a$ declare q text; e text; antes text; j jsonb; j2 jsonb; n int := 0; begin
  foreach q in array array['OW', 'MA'] loop foreach e in array array['rechazado', 'aprobado'] loop foreach n in array array[1000, 400] loop
    perform pg_temp.mov(q || e || n, e); perform pg_temp.saldo('s' || q || e || n); antes := pg_temp.fila(q || e || n);
    j := pg_temp.aplicar(q, 's' || q || e || n, q || e || n, n, 'op' || q || e || n);
    perform pg_temp.r(format('A1 %s: saldo de %s sobre un %s: rechaza y no cambia nada', q, n, e),
      pg_temp.err(j) = 'SA317' and pg_temp.fila(q || e || n) = antes and pg_temp.usado('s' || q || e || n) = 0, j::text);
  end loop; end loop; end loop;
  perform pg_temp.r('A2 el mensaje dice cómo está', (select count(*) = 1 from (select pg_temp.aplicar('OW', 'sOWaprobado400', 'OWaprobado400', 1, 'opm') x) y where x->>'error' = 'SA317:Ese pago ya figura pagado: no se aplicó el saldo a favor.')
    and pg_temp.aplicar('OW', 'sOWrechazado400', 'OWrechazado400', 1, 'opn')->>'error' like '%ya figura rechazado:%');

  perform pg_temp.mov('A3', 'pendiente'); perform pg_temp.saldo('sA3', 3000);
  j := pg_temp.aplicar('MA', 'sA3', 'A3', 400, 'opA3a');
  perform pg_temp.r('A3 parcial a un pendiente: se aplica, sigue pendiente y cambia la versión de la fila',
    pg_temp.err(j) = 'paso' and pg_temp.est('A3') = 'pendiente' and pg_temp.usado('sA3') = 400
    and (select updated_at = now() from public.cash_movements where id = pg_temp.k('A3')), j::text);
  j := pg_temp.aplicar('OW', 'sA3', 'A3', 600, 'opA3b');
  perform pg_temp.r('A4 el resto lo deja pagado', pg_temp.err(j) = 'paso' and pg_temp.est('A3') = 'aprobado' and pg_temp.usado('sA3') = 1000, j::text);
  j2 := pg_temp.aplicar('OW', 'sA3', 'A3', 600, 'opA3b');
  perform pg_temp.r('A5 repetir la misma operación con el pago ya pagado: devuelve la misma y no descuenta otra vez', j2 = j and pg_temp.usado('sA3') = 1000, j2::text);
  perform pg_temp.r('A6 una operación nueva sobre ese pago: rechaza', pg_temp.err(pg_temp.aplicar('OW', 'sA3', 'A3', 1, 'opA6')) = 'SA317' and pg_temp.usado('sA3') = 1000);

  perform pg_temp.mov('A7', 'pendiente'); perform pg_temp.saldo('sA7');
  foreach q in array array['CA', 'CO', 'SA', 'IN'] loop
    j := pg_temp.aplicar(q, 'sA7', 'A7', 100, 'opA7'); j2 := pg_temp.aplicar(q, 'sA7', 'A3', 100, 'opA7');
    perform pg_temp.r('A7 ' || q || ' sigue sin poder, y no se le dice cómo está el pago', j->>'error' = 'P0001:No autorizado para aplicar créditos' and j2 = j and pg_temp.usado('sA7') = 0, j::text);
  end loop;
  perform pg_temp.r('A8 más que lo que falta: rechaza como antes', pg_temp.aplicar('OW', 'sA7', 'A7', 1001, 'opA8')->>'error' like 'P0001:Monto % excede el máximo%');
  update public.cash_movements set supplier_id = pg_temp.k('P2') where id = pg_temp.k('A7');
  perform pg_temp.r('A9 otro proveedor: rechaza como antes', pg_temp.aplicar('OW', 'sA7', 'A7', 100, 'opA9')->>'error' like 'P0001:El movimiento no pertenece al mismo proveedor%');
end $a$;

-- ── R · reemplazar_pago_caja ──
do $r$ declare q text; j jsonb; j2 jsonb; antes text; x record; begin
  for x in select * from (values ('OW', 'aprobado', 'Transferencia', null), ('MA', 'aprobado', 'Transferencia', null), ('CA', 'aprobado', 'Transferencia', 'MA'),
      ('MA', 'rechazado', 'Transferencia', null), ('MA', 'rechazado', 'Efectivo', null)) t(q, e, m, aut) loop
    q := x.q || x.e || x.m; perform pg_temp.mov('v' || q, x.e, x.m); antes := pg_temp.fila('v' || q);
    j := pg_temp.cambiar(x.q, 'v' || q, 'n' || q, '{}', x.aut);
    perform pg_temp.r(format('R1 %s: cambiar un pago %s por %s: rechaza, el viejo queda igual y no nace otro', x.q, x.e, x.m),
      pg_temp.err(j) = 'SA317' and pg_temp.fila('v' || q) = antes and pg_temp.est('n' || q) = 'no está', j::text);
  end loop;
  perform pg_temp.r('R2 el mensaje dice cómo está y qué hacer', pg_temp.cambiar('OW', 'vOWaprobadoTransferencia', 'nR2')->>'error'
    = 'SA317:Ese pago ya figura pagado: no se cambió nada. Para corregirlo, primero volvelo a «Pendiente» en Caja → Movimientos.');
  j := pg_temp.cambiar('OW', 'vOWaprobadoTransferencia', 'nR2', '{"method": "Efectivo", "caja_origen": "Caja Proveedores"}');
  perform pg_temp.r('R3 tampoco pasándolo a efectivo', pg_temp.err(j) = 'SA317' and pg_temp.est('nR2') = 'no está', j::text);

  for x in select * from (values ('OW', null), ('MA', null), ('CA', 'MA')) t(q, aut) loop
    perform pg_temp.mov('p' || x.q, 'pendiente');
    insert into public.documents (id, image_path, sha256, tipo, estado, linked_movement_id) values (pg_temp.k('d' || x.q), 'x', 'p317' || x.q, 'factura', 'procesado', pg_temp.k('p' || x.q));
    j := pg_temp.cambiar(x.q, 'p' || x.q, 'pn' || x.q, jsonb_build_object('supplier_id', pg_temp.k('P2')), x.aut);
    perform pg_temp.r('R4 ' || x.q || ' corrige monto y proveedor de un pendiente: queda uno solo, pendiente, con su foto',
      j->'dio'->>'estado' = 'listo' and pg_temp.est('p' || x.q) = 'no está' and pg_temp.est('pn' || x.q) = 'pendiente'
      and (select amount_crc = 1500 and supplier_id = pg_temp.k('P2') from public.cash_movements where id = pg_temp.k('pn' || x.q))
      and (select linked_movement_id = pg_temp.k('pn' || x.q) from public.documents where id = pg_temp.k('d' || x.q)), j::text);
  end loop;
  update public.cash_movements set status = 'aprobado' where id = pg_temp.k('pnOW');
  j := pg_temp.cambiar('OW', 'pOW', 'pnOW', jsonb_build_object('supplier_id', pg_temp.k('P2')));
  perform pg_temp.r('R5 repetir el mismo cambio después de que se pagó el nuevo: «listo», repetido, y sigue pagado',
    j->'dio'->>'estado' = 'listo' and (j->'dio'->>'repetido')::boolean and pg_temp.est('pnOW') = 'aprobado', j::text);

  for x in select * from (values ('Efectivo', 'Efectivo', 'Caja Proveedores', 'aprobado'), ('Efectivo', 'Transferencia', 'Banco', 'pendiente'), ('SINPE', 'SINPE', 'Banco', 'aprobado')) t(de, a, caja, queda) loop
    q := x.de || x.a; perform pg_temp.mov('e' || q, 'aprobado', x.de);
    j := pg_temp.cambiar('MA', 'e' || q, 'en' || q, jsonb_build_object('method', x.a, 'caja_origen', x.caja));
    perform pg_temp.r(format('R6 un pago en %s se corrige a %s como siempre', x.de, x.a), j->'dio'->>'estado' = 'listo' and pg_temp.est('e' || q) = 'no está' and pg_temp.est('en' || q) = x.queda, j::text);
  end loop;

  perform pg_temp.mov('v8', 'aprobado'); perform pg_temp.mov('p8', 'pendiente'); antes := pg_temp.fila('v8') || pg_temp.fila('p8');
  foreach q in array array['CA', 'CO', 'SA', 'IN', 'MB'] loop
    j := pg_temp.cambiar(q, 'v8', 'n8'); j2 := pg_temp.cambiar(q, 'p8', 'n8');
    perform pg_temp.r('R7 ' || q || ' (sin contraseña, sin rol o de otro local) sigue sin poder, y no se le dice cómo está', pg_temp.err(j) = '42501' and j2 = j and pg_temp.fila('v8') || pg_temp.fila('p8') = antes, j::text);
  end loop;
  perform pg_temp.mov('n9', 'pendiente'); update public.cash_movements set amount_crc = 1500, description = 'Corregido' where id = pg_temp.k('n9');
  j := pg_temp.cambiar('OW', 'v8', 'n9');
  perform pg_temp.r('R8 el nuevo ya estaba y al viejo lo pagaron en el medio: no borra el pagado', pg_temp.err(j) = 'SA317' and pg_temp.est('v8') = 'aprobado', j::text);
end $r$;

-- ── T · terminar_reemplazo_pago («Terminar el cambio») ──
create function pg_temp.par(p text, p_status text, p_metodo text default 'Transferencia') returns void language sql as $f$
  select pg_temp.mov(p, p_status, p_metodo); select pg_temp.mov(p || 'n', 'pendiente');
  insert into public.documents (id, image_path, sha256, tipo, estado, linked_movement_id) values (pg_temp.k('d' || p), 'x', 'p317' || p, 'factura', 'procesado', pg_temp.k(p)) $f$;
create function pg_temp.foto(p text) returns uuid language sql as $f$ select linked_movement_id from public.documents where id = pg_temp.k('d' || p) $f$;
create function pg_temp.terminar(p_quien text, p text, p_aut text default null, p_nuevo text default null) returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('public.terminar_reemplazo_pago(%L, %L, %L, %L)', pg_temp.k(p), pg_temp.k(coalesce(p_nuevo, p || 'n')), 'ficticio-' || lower(p_aut) || '@p317.test', 'ficticia-' || p_aut)) $f$;
do $t$ declare q text; j jsonb; j2 jsonb; antes text; x record; begin
  for x in select * from (values ('OW', 'aprobado', 'Transferencia', null), ('MA', 'aprobado', 'Transferencia', null), ('CA', 'aprobado', 'Transferencia', 'MA'),
      ('MA', 'rechazado', 'Transferencia', null), ('MA', 'rechazado', 'Efectivo', null)) t(q, e, m, aut) loop
    q := 't1' || x.q || x.e || x.m; perform pg_temp.par(q, x.e, x.m); antes := pg_temp.fila(q) || pg_temp.fila(q || 'n');
    j := pg_temp.terminar(x.q, q, x.aut);
    perform pg_temp.r(format('T1 %s termina el cambio de uno %s por %s: no borra ni cambia nada, ni mueve la foto', x.q, x.e, x.m),
      pg_temp.err(j) = '22023' and j->>'detalle' = 'SA317' and pg_temp.fila(q) || pg_temp.fila(q || 'n') = antes and pg_temp.foto(q) = pg_temp.k(q)
      and not exists (select 1 from public.cash_reemplazo_pares where nuevo_id = pg_temp.k(q || 'n')), j::text);
  end loop;
  perform pg_temp.r('T2 el mensaje dice cómo está', pg_temp.terminar('OW', 't1OWaprobadoTransferencia')->>'error' = '22023:El pago anterior ya figura pagado: no se terminó el cambio y no se borró nada.');
  update public.cash_movements set status = 'pendiente' where id = pg_temp.k('t1OWaprobadoTransferencia');
  perform pg_temp.r('T3 si lo vuelven a «Pendiente», se puede terminar', pg_temp.terminar('OW', 't1OWaprobadoTransferencia')->'dio'->>'estado' = 'listo' and pg_temp.est('t1OWaprobadoTransferencia') = 'no está');
  for x in select * from (values ('OW', 'pendiente', 'Transferencia', null), ('CA', 'pendiente', 'Transferencia', 'MA'), ('MA', 'aprobado', 'Efectivo', null), ('MA', 'aprobado', 'SINPE', null)) t(q, e, m, aut) loop
    q := 't4' || x.q || x.m; perform pg_temp.par(q, x.e, x.m); j := pg_temp.terminar(x.q, q, x.aut);
    perform pg_temp.r(format('T4 %s termina el de uno %s por %s como siempre: queda el nuevo, con la foto', x.q, x.e, x.m),
      j->'dio' = '{"estado": "listo", "fotos": 1}' and pg_temp.est(q) = 'no está' and pg_temp.est(q || 'n') = 'pendiente' and pg_temp.foto(q) = pg_temp.k(q || 'n'), j::text);
  end loop;
  update public.cash_movements set status = 'aprobado' where id = pg_temp.k('t4OWTransferencian');
  j := pg_temp.terminar('OW', 't4OWTransferencia');
  perform pg_temp.r('T5 repetir un cambio ya terminado, aun con el nuevo pagado: contesta lo mismo que hoy', j->'dio' = '{"estado": "sin_viejo", "nuevo_esta": true}' and pg_temp.est('t4OWTransferencian') = 'aprobado', j::text);
  perform pg_temp.par('t6', 'aprobado'); perform pg_temp.par('t6p', 'pendiente'); antes := pg_temp.fila('t6') || pg_temp.fila('t6p');
  foreach q in array array['CO', 'SA', 'IN', 'MB'] loop
    j := pg_temp.terminar(q, 't6'); j2 := pg_temp.terminar(q, 't6p');
    perform pg_temp.r('T6 ' || q || ' sigue sin poder, y no se le dice cómo está', pg_temp.err(j) = '42501' and j2 = j and pg_temp.fila('t6') || pg_temp.fila('t6p') = antes, j::text);
  end loop;
  perform pg_temp.r('T6 CA sin la contraseña: tampoco', pg_temp.terminar('CA', 't6p')->>'error' ~ 'No autorizado' and pg_temp.fila('t6') || pg_temp.fila('t6p') = antes);
  update public.cash_movements set supplier_id = pg_temp.k('P2') where id = pg_temp.k('t6n');
  j := pg_temp.terminar('OW', 't6'); j2 := pg_temp.terminar('OW', 't6', null, 'no-existe');
  perform pg_temp.r('T7 si no es el reemplazo, o no está: el mismo rechazo que hoy', j->>'error' like '22023:Ese pago nuevo no es el reemplazo%' and coalesce(j->>'detalle', '') = '' and pg_temp.err(j2) = 'P0002', j::text || j2::text);
end $t$;

-- ── C · catálogo, guarda y vuelta atrás ──
create function pg_temp.distintas(p_cuerpos boolean) returns text language sql as $f$
  select string_agg(coalesce(a.f, p.oid::regprocedure::text), ', ') from _antes317 a full join (select * from pg_proc where pronamespace = 'public'::regnamespace) p on p.oid::regprocedure::text = a.f
   where a.f is null or p.oid is null or a.acl is distinct from p.proacl::text or a.d <> p.prosecdef or a.c is distinct from p.proconfig::text or a.o <> p.proowner
      or (md5(p.prosrc) <> a.h and (p_cuerpos or p.proname not in ('apply_supplier_credit', 'reemplazar_pago_caja', 'terminar_reemplazo_pago'))) $f$;
do $c$ declare v text; begin
  v := pg_temp.distintas(false);
  perform pg_temp.r('C1 permisos, dueño y search_path iguales; ninguna otra función cambió', v is null, v);
  v := pg_temp.corre((select t.v from _t317 t where k = 'm'));
  perform pg_temp.r('G1 aplicada dos veces: se para', v like '317: ya está aplicada%', v);
  v := pg_temp.corre((select t.v from _t317 t where k = 'rb'));
  perform pg_temp.r('V1 la vuelta atrás deja todas las funciones como antes', v = 'corrió' and pg_temp.distintas(true) is null, v || coalesce(pg_temp.distintas(true), ''));
  v := pg_temp.corre((select t.v from _t317 t where k = 'rb'));
  perform pg_temp.r('V2 dos veces: se para', v like '317 rollback: ya están las de antes%', v);
  v := pg_temp.corre((select t.v from _t317 t where k = 'm'));
  perform pg_temp.r('V3 después se puede volver a aplicar', v = 'corrió', v);
end $c$;

do $$ declare v text; n int; m int; begin
  select count(*), count(*) filter (where not ok), string_agg(caso || coalesce(' → ' || left(detalle, 160), ''), E'\n' order by _r317.n) filter (where not ok) into n, m, v from _r317;
  if m > 0 or n <> 63 then raise exception '317-FALLAN % de %: %', m, n, v; end if;
  raise exception '317-OK % casos (descartado)', n;
end $$;
rollback;
