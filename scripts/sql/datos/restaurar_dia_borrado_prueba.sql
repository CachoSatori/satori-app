-- restaurar_dia_borrado_prueba · SOLO STAGING. Arma un «Borrar día» ficticio (fecha 2099-03-15, ids que empiezan con
-- «0d0d»), corre rd_restaurar / rd_deshacer y sus guardas, y termina en ROLLBACK: no deja nada.
-- MARCADOR que llena el runner (restaurar_dia_borrado_prueba.py --armar): la línea del marcador «@@RD@@» → el cuerpo de
-- scripts/sql/datos/restaurar_dia_borrado.sql. Con --mutar <nombre>, ese cuerpo va con una guarda rota a propósito y
-- sus casos tienen que caer. Al final, si algún caso falla: «RD-FALLAN: <números> · <casos>».
-- Las llamadas grandes (restaurar, deshacer, re-restaurar) van por pg_temp.rd_try: si abortan, su caso cae con el código
-- y la batería sigue hasta el veredicto (no se corta antes del resumen).
-- Escenario como el del 27-nov: después del borrado alguien vuelve a cargar a mano el pago de propinas (sin turno,
-- misma fecha CR): la restauración tiene que excluirlo (guarda del gemelo) y restaurar los otros 3.
-- Usa dos perfiles activos cualesquiera, un proveedor cualquiera y el local santa-teresa; si falta algo, el caso 00
-- falla (NO PROBADO no da verde). Montos, textos e ids ficticios. La cascada se SIMULA a mano con el mismo efecto que
-- delete_movement_cascade (snapshot, tarea DESCARTADA/'cascade', delete con FK SET NULL) porque como dueño de la base
-- no hay get_my_role() de gerencia.
begin;
-- @@RD@@

create temp table _r (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _c on commit drop as
select date '2099-03-15' as fecha, 'santa-teresa'::text as loc,
       (select p.id from public.profiles p where p.is_active order by p.id limit 1) as caj,
       (select p.id from public.profiles p where p.is_active order by p.id desc limit 1) as man,
       (select s.id from public.suppliers s order by s.id limit 1) as sup,
       '0d0d0000-0000-4000-8000-00000000a001'::uuid as turno,
       '0d0d0000-0000-4000-8000-00000000a002'::uuid as turno_abierto,
       ' · RESTAURADO 2099-03-16 10:00 CR (prueba)'::text as marca;

insert into _r (caso, ok, detalle)
select '00 hay dos perfiles activos distintos, un proveedor y el local', caj is not null and man is not null
       and caj <> man and sup is not null and exists (select 1 from public.locations where id = loc), null from _c;

-- ── escenario: turno del día + 4 movimientos (2 mercadería con factura, 1 ingreso, 1 propinas) ──────────────────
insert into public.cash_sessions (id, session_date, opened_by, closed_by, status, initial_service_crc,
  initial_suppliers_crc, final_safe_crc, final_bank_crc, notes, created_at, updated_at, shift_type, initial_cash_crc,
  initial_cash_usd, final_cash_crc, final_cash_usd, cajero_name, location_id)
select turno, fecha, caj, man, 'closed', 0, 1000, 0, 0, 'nota ficticia', '2099-03-15 23:00+00', '2099-03-16 06:30+00',
       'Día', 0, 0, 0, 0, 'Caja de prueba', loc from _c;
-- otro turno abierto del día siguiente y un cierre parcial del día: NO se tocan
insert into public.cash_sessions (id, session_date, opened_by, status, initial_suppliers_crc, shift_type, cajero_name, location_id)
select turno_abierto, fecha + 1, man, 'open', 1000, 'Día', 'Caja de prueba', loc from _c;
insert into public.cash_cierres_dia (id, session_date, manager, tipo, propinas_m_crc, location_id)
select '0d0d0000-0000-4000-8000-00000000c001', fecha, 'Gerente de prueba', 'parcial_mediodia', 111, loc from _c;

insert into public.cash_movements (id, client_op_id, session_id, created_by, movement_type, amount_crc, currency,
  exchange_rate, description, supplier_id, supplier_name, status, method, caja_origen, subcategory, shift,
  classification, suggested_classification, suggested_confidence, attachments, created_at, updated_at, location_id)
select v.id, v.id, c.turno, case when v.k = 'tip' then c.man else c.caj end, v.tipo, v.monto, 'CRC', 500, v.descr,
       case when v.k = 'merc' then c.sup end, case when v.k = 'merc' then 'Proveedor de prueba' else '' end,
       v.status, v.metodo, v.caja, v.sub, v.shift, v.clas, v.clas, case when v.clas is not null then 0.9 end,
       v.att, v.ts, v.ts, c.loc
  from _c c, (values
    ('0d0d0000-0000-4000-8000-0000000000b1'::uuid, 'merc', 'egreso_mercaderia', 1111.11, 'F-0001 · fact 2099-03-15',
     'pendiente', 'Transferencia', 'Banco', 'Proveedor mercadería', '', 'mercaderia', '[]'::jsonb, '2099-03-15 23:10:00.123+00'::timestamptz),
    ('0d0d0000-0000-4000-8000-0000000000b2', 'merc', 'egreso_mercaderia', 2222, 'F-0002 · fact 2099-03-15',
     'pendiente', 'Transferencia', 'Banco', 'Proveedor mercadería', '', 'mercaderia', '[{"path":"prueba/x.jpg"}]', '2099-03-15 23:11:00+00'),
    ('0d0d0000-0000-4000-8000-0000000000b3', 'ing', 'ingreso', 333, 'Ingreso de prueba',
     'aprobado', 'Efectivo', 'Registradora', 'Ingreso adicional', 'Día', null, '[]', '2099-03-15 23:12:00+00'),
    ('0d0d0000-0000-4000-8000-0000000000b4', 'tip', 'egreso_personal', 444, 'Propinas turno 2099-03-15 Noche',
     'aprobado', 'Efectivo', 'Registradora', 'Propinas por turno', 'Noche', null, '[]', '2099-03-16 06:20:00+00')
  ) as v(id, k, tipo, monto, descr, status, metodo, caja, sub, shift, clas, att, ts);

-- facturas enlazadas (como las deja la app), un segundo después de cada movimiento de mercadería
-- d1 trae total = monto de b1; d2 sin total (calza por cercanía); d5 suelto del mismo usuario con total = monto de b2,
-- entre b1 y b2 (para el par cruzado: RD-DOC-MONTO y RD-DOC-NO-CERCANA)
insert into public.documents (id, image_path, sha256, tipo, estado, linked_movement_id, created_by, created_at, raw_json)
select v.doc, 'prueba/' || v.doc || '.jpg', 'sha-ficticio-' || v.doc, 'factura', 'procesado', v.mov, c.caj, v.ts, v.rj
  from _c c, (values
    ('0d0d0000-0000-4000-8000-0000000000d1'::uuid, '0d0d0000-0000-4000-8000-0000000000b1'::uuid, '2099-03-15 23:10:01+00'::timestamptz,
     '{"total": 1111.11}'::jsonb),
    ('0d0d0000-0000-4000-8000-0000000000d2', '0d0d0000-0000-4000-8000-0000000000b2', '2099-03-15 23:11:01+00', '{"total": null}'),
    -- documento de OTRO usuario, suelto, para la guarda RD-DOC-NO-CALZA
    ('0d0d0000-0000-4000-8000-0000000000d3', null, '2099-03-15 23:10:02+00', null),
    ('0d0d0000-0000-4000-8000-0000000000d5', null, '2099-03-15 23:10:30+00', '{"total": 2222}')
  ) as v(doc, mov, ts, rj);
update public.documents set created_by = (select man from _c) where id = '0d0d0000-0000-4000-8000-0000000000d3';

-- fotos de ANTES del borrado (lo que la restauración tiene que dejar igual)
create temp table _antes on commit drop as
select 'turno'::text k, s.id, to_jsonb(s) j from public.cash_sessions s where s.id = (select turno from _c)
union all select 'abierto', s.id, to_jsonb(s) from public.cash_sessions s where s.id = (select turno_abierto from _c)
union all select 'cierre', c.id, to_jsonb(c) from public.cash_cierres_dia c where c.id = '0d0d0000-0000-4000-8000-00000000c001'
union all select 'mov', m.id, to_jsonb(m) from public.cash_movements m where m.session_id = (select turno from _c)
union all select 'tarea', t.cash_movement_id, to_jsonb(t) from public.inventory_review_task t
           where t.cash_movement_id in (select m.id from public.cash_movements m where m.session_id = (select turno from _c));

insert into _r (caso, ok, detalle)
select '01 escenario: 1 turno, 4 movimientos, 2 tareas de inventario (trigger), 2 facturas',
       count(*) filter (where k = 'turno') = 1 and count(*) filter (where k = 'mov') = 4
       and count(*) filter (where k = 'tarea') = 2, string_agg(k, ',') from _antes;

-- ── simulación de «Borrar TODO el día»: cascada por movimiento (hora distinta cada uno) + delete crudo del turno ──
insert into public.movement_deletions (deleted_by, authorized_by, deleted_at, note, movement_snapshot,
  inventory_snapshot, credit_applications_snapshot)
select c.man, c.man, '2099-03-16 06:40:00+00'::timestamptz + (row_number() over (order by m.id)) * interval '1 second',
       'Borrado de día completo ' || c.fecha, to_jsonb(m), '[]', '[]'
  from public.cash_movements m, _c c where m.session_id = c.turno;
update public.inventory_review_task t
   set status = 'DESCARTADA', discarded_by = d.deleted_by, discarded_at = d.deleted_at, discard_reason = 'cascade'
  from public.movement_deletions d
 where d.note = 'Borrado de día completo 2099-03-15' and t.cash_movement_id = (d.movement_snapshot->>'id')::uuid;
delete from public.cash_movements where session_id = (select turno from _c);
delete from public.cash_sessions where id = (select turno from _c);
-- después del borrado: el manager vuelve a cargar el pago de propinas por la puerta del Cierre (sin turno; la app lo
-- fecha a las 12:00 UTC = 06:00 CR del día)
insert into public.cash_movements (id, session_id, created_by, movement_type, amount_crc, currency, exchange_rate,
  description, status, method, caja_origen, subcategory, shift, created_at, updated_at, location_id)
select '0d0d0000-0000-4000-8000-0000000000e4', null, c.man, 'egreso_personal', 444, 'CRC', 500,
       'Propinas turno 2099-03-15 Noche', 'aprobado', 'Efectivo', 'Registradora', 'Propinas por turno', '',
       '2099-03-15 12:00+00', '2099-03-16 07:00+00', c.loc from _c c;
create temp table _gemelo on commit drop as
select to_jsonb(m) j from public.cash_movements m where m.id = '0d0d0000-0000-4000-8000-0000000000e4';

insert into _r (caso, ok, detalle)
select '02 borrado simulado: turno y movimientos fuera, tareas sueltas DESCARTADA, facturas sueltas',
       not exists (select 1 from public.cash_sessions where id = (select turno from _c))
       and not exists (select 1 from public.cash_movements where id in (select id from _antes where k = 'mov'))
       and (select count(*) from public.inventory_review_task t
             where (t.id::text) in (select j->>'id' from _antes where k = 'tarea')
               and t.cash_movement_id is null and t.status = 'DESCARTADA') = 2
       and (select count(*) from public.documents where id in ('0d0d0000-0000-4000-8000-0000000000d1',
             '0d0d0000-0000-4000-8000-0000000000d2') and linked_movement_id is null) = 2, null;

-- parámetros como los armaría el pase: el turno sale de la foto (en prod se reconstruye)
create temp table _p on commit drop as
select (select j from _antes where k = 'turno') as turno_j,
       '[{"document_id":"0d0d0000-0000-4000-8000-0000000000d1","movement_id":"0d0d0000-0000-4000-8000-0000000000b1"},
         {"document_id":"0d0d0000-0000-4000-8000-0000000000d2","movement_id":"0d0d0000-0000-4000-8000-0000000000b2"}]'::jsonb as docs,
       '{0d0d0000-0000-4000-8000-0000000000b4}'::uuid[] as excl;

-- helper: corre una llamada y devuelve el código de la excepción (RD-…) o 'RD-SIN-ERROR'. SIEMPRE deshace lo que hizo
-- (si no aborta, aborta a propósito con RD-SIN-ERROR): así una guarda rota no ensucia los casos que siguen.
create or replace function pg_temp.rd_error(p_sql text) returns text language plpgsql as $f$
begin
  execute p_sql;
  raise exception 'RD-SIN-ERROR: no abortó';
exception when others then
  return split_part(sqlerrm, ':', 1);
end $f$;
-- helper: corre una llamada que devuelve jsonb; si aborta, devuelve {"error": código, "msg": …} (lo suyo se deshace)
create or replace function pg_temp.rd_try(p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  execute p_sql into r;
  return r;
exception when others then
  return jsonb_build_object('error', split_part(sqlerrm, ':', 1), 'msg', sqlerrm);
end $f$;

-- ── guardas ANTES de restaurar ──────────────────────────────────────────────────────────────────────────────
insert into _r (caso, ok, detalle)
select '03 guarda: cantidad esperada distinta → RD-CANTIDAD', e = 'RD-CANTIDAD', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 5, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, c.marca)) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '04 guarda: ya hay OTRO turno de esa fecha → RD-TURNO-OTRO (y no queda nada)', e = 'RD-TURNO-OTRO'
       and not exists (select 1 from public.cash_movements where id in (select id from _antes where k = 'mov')), e
  from (select pg_temp.rd_error(format(
          'insert into public.cash_sessions (id, session_date, opened_by, location_id) values (%L, %L, %L, %L);'
          || 'select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          '0d0d0000-0000-4000-8000-00000000a009', c.fecha, c.man, c.loc, c.fecha, c.loc, p.turno_j, p.docs, c.marca, p.excl)) e
          from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '05 guarda: factura de otro usuario → RD-DOC-NO-CALZA (y no queda nada)', e = 'RD-DOC-NO-CALZA'
       and not exists (select 1 from public.cash_sessions where id = (select turno from _c)), e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)', c.fecha, c.loc, p.turno_j,
          '[{"document_id":"0d0d0000-0000-4000-8000-0000000000d3","movement_id":"0d0d0000-0000-4000-8000-0000000000b1"}]',
          c.marca, p.excl)) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '05b guarda: par cruzado con total de OTRO monto → RD-DOC-MONTO', e = 'RD-DOC-MONTO', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)', c.fecha, c.loc, p.turno_j,
          '[{"document_id":"0d0d0000-0000-4000-8000-0000000000d5","movement_id":"0d0d0000-0000-4000-8000-0000000000b1"}]',
          c.marca, p.excl)) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '05c guarda: factura sin total que NO es la más cercana → RD-DOC-NO-CERCANA', e = 'RD-DOC-NO-CERCANA', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)', c.fecha, c.loc, p.turno_j,
          '[{"document_id":"0d0d0000-0000-4000-8000-0000000000d2","movement_id":"0d0d0000-0000-4000-8000-0000000000b1"}]',
          c.marca, p.excl)) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '07 guarda: el pago de propinas tiene un GEMELO vivo (recargado a mano) → RD-GEMELO (y no queda nada)',
       e = 'RD-GEMELO' and not exists (select 1 from public.cash_sessions where id = (select turno from _c)), e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, c.marca)) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '08 guarda: excluir un id que no es del borrado → RD-EXCLUIR', e = 'RD-EXCLUIR', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, c.marca, '{0d0d0000-0000-4000-8000-0000000000e4}')) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '09 el gemelo es por fecha CR: con el vivo movido al día siguiente ya no frena (y rd_error lo deshace)',
       e = 'RD-SIN-ERROR' and not exists (select 1 from public.cash_sessions where id = (select turno from _c)), e
  from (select pg_temp.rd_error(format(
          'update public.cash_movements set created_at = %L where id = %L;'
          || 'select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L)',
          '2099-03-16 12:00+00', '0d0d0000-0000-4000-8000-0000000000e4', c.fecha, c.loc, p.turno_j, p.docs, c.marca)) e
          from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '06 guarda: marca sin « · RESTAURADO» → RD-PARAM', e = 'RD-PARAM', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, ' restaurado')) e from _c c, _p p) x;

-- ── restauración ──────────────────────────────────────────────────────────────────────────────────────────
create temp table _res on commit drop as
select pg_temp.rd_try(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
         c.fecha, c.loc, p.turno_j, p.docs, c.marca, p.excl)) as r from _c c, _p p;

insert into _r (caso, ok, detalle)
select '10 resumen: turno recreado, 1 excluido, 3 insertados, 2 tareas re-enlazadas, 0 nuevas, 2 facturas, 3 notas',
       r->>'turno' = 'recreado' and (r->>'excluidos')::int = 1 and (r->>'movimientos_insertados')::int = 3
       and (r->>'tareas_reenlazadas')::int = 2
       and (r->>'tareas_nuevas')::int = 0 and (r->>'docs_enlazados')::int = 2 and (r->>'notas_marcadas')::int = 3,
       r::text from _res;

insert into _r (caso, ok, detalle)
select '11 turno igual a la foto (mismo id y todas las columnas)',
       (select to_jsonb(s) from public.cash_sessions s where s.id = (select turno from _c)) = (select j from _antes where k = 'turno'), null;

insert into _r (caso, ok, detalle)
select '12 cada movimiento igual a la foto (id, created_by, created_at, updated_at, status, attachments, local…); el excluido no',
       count(*) = 3 and bool_and(to_jsonb(m) = a.j)
       and not exists (select 1 from public.cash_movements where id = '0d0d0000-0000-4000-8000-0000000000b4')
       and (select to_jsonb(m) from public.cash_movements m where m.id = '0d0d0000-0000-4000-8000-0000000000e4') = (select j from _gemelo), null
  from _antes a join public.cash_movements m on m.id = a.id where a.k = 'mov';

insert into _r (caso, ok, detalle)
select '13 tareas: la MISMA tarea vuelve PENDIENTE y enlazada; ninguna duplicada',
       (select count(*) from public.inventory_review_task t where t.cash_movement_id in (select id from _antes where k = 'mov')) = 2
       and (select bool_and(t.status = 'PENDIENTE' and t.discarded_at is null and t.discard_reason is null
                            and (t.id::text) = (a.j->>'id'))
              from _antes a join public.inventory_review_task t on t.cash_movement_id = a.id where a.k = 'tarea'), null;

insert into _r (caso, ok, detalle)
select '14 facturas re-enlazadas; la de otro usuario sigue suelta',
       (select count(*) from public.documents where (id, linked_movement_id) in (
          ('0d0d0000-0000-4000-8000-0000000000d1'::uuid, '0d0d0000-0000-4000-8000-0000000000b1'::uuid),
          ('0d0d0000-0000-4000-8000-0000000000d2'::uuid, '0d0d0000-0000-4000-8000-0000000000b2'::uuid))) = 2
       and (select linked_movement_id is null from public.documents where id = '0d0d0000-0000-4000-8000-0000000000d3'), null;

insert into _r (caso, ok, detalle)
select '15 historial: las 4 filas de borrado siguen, nota = original + marca (el excluido sin marca), snapshot intacto',
       count(*) = 4 and bool_and(d.note = 'Borrado de día completo 2099-03-15'
                                 || case when a.id = '0d0d0000-0000-4000-8000-0000000000b4' then '' else c.marca end)
       and bool_and(to_jsonb(jsonb_populate_record(null::public.cash_movements, d.movement_snapshot)) = a.j), null
  from public.movement_deletions d join _antes a on a.k = 'mov' and a.id = (d.movement_snapshot->>'id')::uuid, _c c
 where d.note like 'Borrado de día completo 2099-03-15%';

insert into _r (caso, ok, detalle)
select '16 NO toca el turno abierto de otro día ni el cierre',
       (select to_jsonb(s) from public.cash_sessions s where s.id = (select turno_abierto from _c)) = (select j from _antes where k = 'abierto')
       and (select to_jsonb(c) from public.cash_cierres_dia c where c.id = '0d0d0000-0000-4000-8000-00000000c001') = (select j from _antes where k = 'cierre'), null;

-- ── idempotencia y guardas DESPUÉS de restaurar ──────────────────────────────────────────────────────────────
insert into _r (caso, ok, detalle)
select '20 idempotente: segunda corrida no duplica nada',
       x.r->>'turno' = 'ya estaba' and (x.r->>'movimientos_insertados')::int = 0 and (x.r->>'movimientos_ya_estaban')::int = 3
       and (x.r->>'docs_ya_estaban')::int = 2 and (x.r->>'notas_marcadas')::int = 0
       and (select count(*) from public.cash_movements where id in (select id from _antes where k = 'mov')) = 3
       and (select count(*) from public.inventory_review_task t where t.cash_movement_id in (select id from _antes where k = 'mov')) = 2,
       x.r::text
  from (select pg_temp.rd_try(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, c.marca, p.excl)) r from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '21 guarda: movimiento ya existe con OTROS datos → RD-MOV-DISTINTO', e = 'RD-MOV-DISTINTO', e
  from (select pg_temp.rd_error(format(
          'update public.cash_movements set amount_crc = amount_crc + 1 where id = %L;'
          || 'select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          '0d0d0000-0000-4000-8000-0000000000b3', c.fecha, c.loc, p.turno_j, p.docs, c.marca, p.excl)) e
          from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '22 guarda: turno ya existe con OTROS datos → RD-TURNO-DISTINTO', e = 'RD-TURNO-DISTINTO', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          c.fecha, c.loc, jsonb_set(p.turno_j, '{cajero_name}', '"otro"'), p.docs, c.marca, p.excl)) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '22b guarda: excluir algo que ya se restauró → RD-EXCLUIR-YA', e = 'RD-EXCLUIR-YA', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, c.marca, '{0d0d0000-0000-4000-8000-0000000000b3}')) e from _c c, _p p) x;

insert into _r (caso, ok, detalle)
select '23 guarda de la vuelta atrás: el turno tiene un movimiento nuevo → RD-DES-TURNO', e = 'RD-DES-TURNO', e
  from (select pg_temp.rd_error(format(
          'insert into public.cash_movements (session_id, created_by, movement_type, amount_crc, description, location_id)'
          || ' values (%L, %L, %L, 1, %L, %L); select pg_temp.rd_deshacer(%L, %L, %L, %L)',
          c.turno, c.man, 'ingreso', 'nuevo de prueba', c.loc, c.fecha, c.loc, c.turno, c.marca)) e from _c c) x;

insert into _r (caso, ok, detalle)
select '24 guarda de la vuelta atrás: marca que no calza con cantidad esperada → RD-DES-CANTIDAD (no «nada que deshacer»)',
       e = 'RD-DES-CANTIDAD', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_deshacer(%L, %L, %L, %L, 3)',
          c.fecha, c.loc, c.turno, ' · RESTAURADO otra marca')) e from _c c) x;

insert into _r (caso, ok, detalle)
select '25 guarda de la vuelta atrás: cantidad esperada distinta de la marcada → RD-DES-CANTIDAD', e = 'RD-DES-CANTIDAD', e
  from (select pg_temp.rd_error(format('select pg_temp.rd_deshacer(%L, %L, %L, %L, 4)',
          c.fecha, c.loc, c.turno, c.marca)) e from _c c) x;

insert into _r (caso, ok, detalle)
select '26 chequeo final de la vuelta atrás: si un movimiento no sale (trigger que lo frena) → RD-DES-QUEDAN', e = 'RD-DES-QUEDAN', e
  from (select pg_temp.rd_error(format(
          'create function public.rd_prueba_frena() returns trigger language plpgsql as $t$ begin return null; end $t$;'
          || 'create trigger rd_prueba_frena before delete on public.cash_movements for each row'
          || ' when (old.id = %L) execute function public.rd_prueba_frena();'
          || 'select pg_temp.rd_deshacer(%L, %L, %L, %L, 3)',
          '0d0d0000-0000-4000-8000-0000000000b3', c.fecha, c.loc, c.turno, c.marca)) e from _c c) x;

-- ── vuelta atrás ──────────────────────────────────────────────────────────────────────────────────────────
create temp table _des on commit drop as
select pg_temp.rd_try(format('select pg_temp.rd_deshacer(%L, %L, %L, %L, 3)', c.fecha, c.loc, c.turno, c.marca)) as r from _c c;

insert into _r (caso, ok, detalle)
select '30 vuelta atrás: vuelve al estado borrado (sin turno ni movimientos, tareas DESCARTADA con su hora, facturas sueltas, nota original)',
       (r->>'movimientos_sacados')::int = 3 and r->>'turno' = 'borrado' and (r->>'notas_desmarcadas')::int = 3
       and (select to_jsonb(m) from public.cash_movements m where m.id = '0d0d0000-0000-4000-8000-0000000000e4') = (select j from _gemelo)
       and not exists (select 1 from public.cash_sessions where id = (select turno from _c))
       and not exists (select 1 from public.cash_movements where id in (select id from _antes where k = 'mov'))
       and (select count(*) from public.inventory_review_task t join public.movement_deletions d
              on d.note = 'Borrado de día completo 2099-03-15' and t.discarded_at = d.deleted_at
             where (t.id::text) in (select j->>'id' from _antes where k = 'tarea')
               and t.cash_movement_id is null and t.status = 'DESCARTADA' and t.discard_reason = 'cascade') = 2
       and (select count(*) from public.documents where id in ('0d0d0000-0000-4000-8000-0000000000d1',
             '0d0d0000-0000-4000-8000-0000000000d2') and linked_movement_id is null) = 2
       and (select to_jsonb(s) from public.cash_sessions s where s.id = (select turno_abierto from _c)) = (select j from _antes where k = 'abierto'),
       r::text from _des;

insert into _r (caso, ok, detalle)
select '31 se puede volver a restaurar después de deshacer (mismo resultado)',
       x.r->>'turno' = 'recreado' and (x.r->>'movimientos_insertados')::int = 3 and (x.r->>'tareas_reenlazadas')::int = 2,
       x.r::text
  from (select pg_temp.rd_try(format('select pg_temp.rd_restaurar(%L, %L, 4, %L, %L, %L, %L)',
          c.fecha, c.loc, p.turno_j, p.docs, c.marca, p.excl)) r from _c c, _p p) x;

-- ── veredicto ─────────────────────────────────────────────────────────────────────────────────────────────
select n, caso, ok, detalle from _r order by n;
do $v$
declare v text;
begin
  select string_agg(split_part(caso, ' ', 1), ',' order by n) || ' · ' || string_agg(caso, ' | ' order by n) into v
    from _r where ok is not true;
  if v is not null then raise exception 'RD-FALLAN: %', v; end if;
  raise notice 'RD-OK: % casos', (select count(*) from _r);
end $v$;
rollback;
