-- 257_pruebas · Proveedores PR 4: alta y edición solo por las vías previstas.
-- Staging (o Postgres local) en UNA transacción descartada: mide la matriz rol × operación ANTES (sin la 257), aplica la
-- 257, la mide DESPUÉS, prueba la segunda llave y el catálogo, mide el costo (P2), aplica el rollback y la mide otra vez
-- (= ANTES). Termina en ROLLBACK. Nunca prod.
-- Se corre con scripts/sql/257_pruebas.py (--armar imprime el SQL para el conector de staging; --mutar X rompe la 257 a
-- propósito y cada mutación tiene que hacer caer sus casos, R41).
--
-- MARCADORES que llena el runner: «-- @@257@@» → cuerpo de supabase/migrations/257_proveedor_via_prevista.sql sin
-- begin/commit (con --mutar, roto); «-- @@257R@@» → cuerpo de scripts/sql/257_rollback.sql sin begin/commit.
--
-- Todo ficticio: proveedores «Zzp257 …». Usuarios ficticios (JWT simulado): OW owner (el primero activo de la base) ·
-- CO contador · MA manager · CA cajero. Cada operación se hace y se DESHACE (subtransacción que aborta a propósito): la
-- siguiente parte de la misma base.
begin;

create temp table _huella257 on commit drop as
  select count(*) as n, md5(coalesce(string_agg(to_jsonb(s)::text, ',' order by s.id), '')) as h from public.suppliers s;
create temp table _caja257 on commit drop as
  select count(*) as n, md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')) as h from public.cash_movements m;

create temp table _r257 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _m257 (fase text, rol text, op text, res text, primary key (fase, rol, op)) on commit drop;

-- Usuarios ficticios
create temp table _u257 (k text primary key, id uuid) on commit drop;
grant select on _u257 to anon, authenticated;
insert into _u257 values
  ('OW', (select p.id from public.profiles p where p.is_active and p.role::text = 'owner' order by p.id limit 1)),
  ('CO', '00000000-0000-4000-8257-0000000000c0'), ('MA', '00000000-0000-4000-8257-0000000000a1'),
  ('CA', '00000000-0000-4000-8257-0000000000ca');
create function pg_temp.u(p_k text) returns uuid language sql stable as $f$ select id from _u257 where k = p_k $f$;
insert into auth.users (id, raw_user_meta_data)
select id, json_build_object('full_name', 'Ficticio ' || k)::jsonb from _u257 where k <> 'OW';
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('OW'), 'role', 'authenticated')::text, true);
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('CO', 'contador'), ('MA', 'manager'), ('CA', 'cajero')) x(k, rol)
 where p.id = pg_temp.u(x.k);
select set_config('request.jwt.claims', '', true);

-- Proveedor fijo (lo carga el sistema: postgres)
insert into public.suppliers (id, name, category, metodo_pago, moneda, ciclo_pago, is_active)
values ('00000000-0000-4000-8257-00000000f001', 'Zzp257 Fijo', 'Otros', 'Efectivo', 'CRC', 'Semanal', true);

-- Una operación como X: se hace y se deshace. Resultado: ok · 0 filas · rls · VIA_PREVISTA · SOLO_DUENO · error <estado>.
create function pg_temp.op(p_k text, p_sql text) returns text language plpgsql as $f$
declare n bigint; r text;
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(p_k), 'role', 'authenticated')::text, true);
    set local role authenticated;
    execute p_sql;
    get diagnostics n = row_count;
    raise exception using errcode = 'P0257', message = case when n > 0 then 'ok' else '0 filas' end;
  exception
    when sqlstate 'P0257' then r := sqlerrm;
    when others then
      r := case when sqlerrm like 'new row violates row-level security%' then 'rls'
                when sqlerrm like 'VIA_PREVISTA%' then 'VIA_PREVISTA'
                when sqlerrm like 'SOLO_DUENO%' then 'SOLO_DUENO'
                else 'error ' || sqlstate || ' ' || left(sqlerrm, 80) end;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return r;
end $f$;

-- Las operaciones (F = el proveedor fijo)
create temp table _ops257 (op text primary key, orden int, que text, sql text) on commit drop;
insert into _ops257 values
  ('I1', 1, 'INSERT directo en suppliers (API)', $s$insert into public.suppliers (name) values ('Zzp257 Directo')$s$),
  ('U1', 2, '«✏ Editar»: nombre, categoría y contacto', $s$update public.suppliers set name = 'Zzp257 Fijo B', category = 'Pescado', contact = 'Zzp257 contacto' where id = '00000000-0000-4000-8257-00000000f001'$s$),
  ('U2', 3, 'alias por UPDATE directo (respaldo de la 153)', $s$update public.suppliers set aliases = array['zzp257 alias'] where id = '00000000-0000-4000-8257-00000000f001'$s$),
  ('U3', 4, 'UPDATE de otra columna (created_at)', $s$update public.suppliers set created_at = created_at - interval '1 day' where id = '00000000-0000-4000-8257-00000000f001'$s$),
  ('U4', 5, 'UPDATE de datos de pago (cuenta IBAN)', $s$update public.suppliers set cuenta_iban = 'CR00ZZ2570000000000001' where id = '00000000-0000-4000-8257-00000000f001'$s$),
  ('U5', 6, 'desactivar (is_active)', $s$update public.suppliers set is_active = false where id = '00000000-0000-4000-8257-00000000f001'$s$),
  ('R1', 7, '«+ Nuevo Proveedor» (proveedor_alta, 245)', $s$select 1 where public.proveedor_alta(p_cedula => null, p_emite_fe => 'no', p_nombre => 'Zzp257 Alta Nueva', p_sin_fe_motivo => 'ficticio 257') ->> 'accion' = 'creado'$s$),
  ('R2', 8, 'alias aprendido (proveedor_agregar_alias, 153)', $s$select 1 where public.proveedor_agregar_alias('00000000-0000-4000-8257-00000000f001', 'zzp257 otro alias')$s$),
  ('R3', 9, 'buscar (proveedor_buscar, 245)', $s$select 1 where public.proveedor_buscar('Zzp257') is not null$s$),
  ('S1', 10, 'leer la lista (Caja → Proveedores)', $s$select 1 from public.suppliers where id = '00000000-0000-4000-8257-00000000f001'$s$),
  ('D1', 11, 'DELETE', $s$delete from public.suppliers where id = '00000000-0000-4000-8257-00000000f001'$s$);

create function pg_temp.matriz(p_fase text) returns void language plpgsql as $f$
declare o record; k text;
begin
  for o in select * from _ops257 order by orden loop
    foreach k in array array['OW', 'CO', 'MA', 'CA'] loop
      insert into _m257 values (p_fase, k, o.op, pg_temp.op(k, o.sql));
    end loop;
  end loop;
end $f$;

-- Lo esperado (antes = lo que hay hoy en prod y staging; después = la 257). Después, el INSERT directo de contador,
-- manager y cajero cae primero en el trigger (BEFORE corre antes que el WITH CHECK de la RLS): «VIA_PREVISTA».
create temp table _esp257 (fase text, op text, ow text, co text, ma text, ca text) on commit drop;
insert into _esp257 values
  ('antes', 'I1', 'ok', 'rls', 'ok', 'ok'),
  ('antes', 'U1', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'U2', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'U3', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'U4', 'ok', 'ok', 'SOLO_DUENO', 'SOLO_DUENO'),
  ('antes', 'U5', 'ok', 'ok', 'SOLO_DUENO', 'SOLO_DUENO'),
  ('antes', 'R1', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'R2', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'R3', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'S1', 'ok', 'ok', 'ok', 'ok'),
  ('antes', 'D1', 'ok', '0 filas', '0 filas', '0 filas'),
  ('despues', 'I1', 'ok', 'VIA_PREVISTA', 'VIA_PREVISTA', 'VIA_PREVISTA'),
  ('despues', 'U1', 'ok', 'ok', 'ok', 'ok'),
  ('despues', 'U2', 'ok', 'ok', 'ok', 'ok'),
  ('despues', 'U3', 'ok', 'ok', 'VIA_PREVISTA', 'VIA_PREVISTA'),
  ('despues', 'U4', 'ok', 'ok', 'SOLO_DUENO', 'SOLO_DUENO'),
  ('despues', 'U5', 'ok', 'ok', 'SOLO_DUENO', 'SOLO_DUENO'),
  ('despues', 'R1', 'ok', 'ok', 'ok', 'ok'),
  ('despues', 'R2', 'ok', 'ok', 'ok', 'ok'),
  ('despues', 'R3', 'ok', 'ok', 'ok', 'ok'),
  ('despues', 'S1', 'ok', 'ok', 'ok', 'ok'),
  ('despues', 'D1', 'ok', '0 filas', '0 filas', '0 filas');

create function pg_temp.casos_fase(p_fase text, p_esp text, p_pref text) returns void language plpgsql as $f$
begin
  insert into _r257 (caso, ok, detalle)
  select p_pref || '-' || e.op || ' ' || p_fase || ': ' || o.que,
         (select string_agg(m.rol || '=' || m.res, ' · ' order by m.rol) from _m257 m where m.fase = p_fase and m.op = e.op)
           = 'CA=' || e.ca || ' · CO=' || e.co || ' · MA=' || e.ma || ' · OW=' || e.ow,
         (select string_agg(m.rol || '=' || m.res, ' · ' order by m.rol) from _m257 m where m.fase = p_fase and m.op = e.op)
           || ' (esperado CA=' || e.ca || ' · CO=' || e.co || ' · MA=' || e.ma || ' · OW=' || e.ow || ')'
    from _esp257 e join _ops257 o using (op)
   where e.fase = p_esp
   order by o.orden;
end $f$;

-- ── 1. ANTES (sin la 257) ────────────────────────────────────────────────────────────────────────────────────
select pg_temp.matriz('antes');
select pg_temp.casos_fase('antes', 'antes', 'A');

-- P2 antes: el cajero edita la categoría de TODOS los proveedores (sin cambiarla), con el volumen de la base + relleno
insert into public.suppliers (name, category, metodo_pago, moneda, ciclo_pago, is_active)
select 'Zzp257 Relleno ' || g, 'Otros', 'Efectivo', 'CRC', 'Semanal', true
  from generate_series(1, greatest(0, 200 - (select count(*) from public.suppliers))) g;
create temp table _p2257 (fase text, filas bigint, ms numeric) on commit drop;
create function pg_temp.p2(p_fase text) returns void language plpgsql as $f$
declare t0 timestamptz; n bigint; ms numeric;
begin
  begin  -- se hace y se deshace (no deja updated_at cambiado)
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('CA'), 'role', 'authenticated')::text, true);
    set local role authenticated;
    t0 := clock_timestamp();
    update public.suppliers set category = category;
    get diagnostics n = row_count;
    ms := round(extract(epoch from clock_timestamp() - t0) * 1000, 1);
    raise exception using errcode = 'P0257', message = 'deshacer';
  exception when sqlstate 'P0257' then null;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into _p2257 values (p_fase, n, ms);
end $f$;
select pg_temp.p2('antes');

-- ── 2. La 257 ────────────────────────────────────────────────────────────────────────────────────────────────
-- @@257@@   (aquí va el cuerpo de la 257 sin begin/commit)

select pg_temp.p2('despues');
-- el relleno de P2 se va (como postgres: lo deja la 257)
delete from public.suppliers where name like 'Zzp257 Relleno %';

-- ── 3. DESPUÉS ───────────────────────────────────────────────────────────────────────────────────────────────
select pg_temp.matriz('despues');
select pg_temp.casos_fase('despues', 'despues', 'B');

-- ── 4. Catálogo y segunda llave ──────────────────────────────────────────────────────────────────────────────
insert into _r257 (caso, ok, detalle)
select 'C1 una sola política de INSERT en suppliers y es del owner',
       (select count(*) from pg_policies where schemaname = 'public' and tablename = 'suppliers' and cmd = 'INSERT') = 1
       and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'suppliers' and cmd = 'INSERT'
                     and policyname = 'suppliers_owner_insert' and with_check = '(get_my_role() = ''owner''::user_role)'),
       (select string_agg(policyname || ': ' || coalesce(with_check, ''), ' | ') from pg_policies
         where schemaname = 'public' and tablename = 'suppliers' and cmd = 'INSERT');
insert into _r257 (caso, ok, detalle)
select 'C2 la función del trigger es SECURITY INVOKER, anon no la ejecuta, y el trigger es BEFORE INSERT OR UPDATE',
       not p.prosecdef and not has_function_privilege('anon', p.oid, 'EXECUTE')
       and exists (select 1 from pg_trigger t where t.tgrelid = 'public.suppliers'::regclass and t.tgname = 'trg_suppliers_via_prevista'
                     and t.tgenabled = 'O' and (t.tgtype & 2) = 2 and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16 and (t.tgtype & 8) = 0),
       null
  from pg_proc p where p.oid = 'public._suppliers_via_prevista()'::regprocedure;

-- Segunda llave: con una política de INSERT abierta a todos (como si alguien la volviera a abrir), el trigger frena igual
create policy zzp257_abierta on public.suppliers for insert to authenticated with check (true);
insert into _r257 (caso, ok, detalle)
select 'C3 segunda llave: con la política abierta, cajero, manager y contador siguen sin INSERT directo; el owner sí',
       pg_temp.op('CA', (select sql from _ops257 where op = 'I1')) = 'VIA_PREVISTA'
       and pg_temp.op('MA', (select sql from _ops257 where op = 'I1')) = 'VIA_PREVISTA'
       and pg_temp.op('CO', (select sql from _ops257 where op = 'I1')) = 'VIA_PREVISTA'
       and pg_temp.op('OW', (select sql from _ops257 where op = 'I1')) = 'ok',
       'CA=' || pg_temp.op('CA', (select sql from _ops257 where op = 'I1')) || ' · OW=' || pg_temp.op('OW', (select sql from _ops257 where op = 'I1'));
drop policy zzp257_abierta on public.suppliers;

-- Lista blanca: una columna NUEVA de suppliers queda protegida sola (sin tocar la 257)
alter table public.suppliers add column zzp257_nueva text;
insert into _r257 (caso, ok, detalle)
select 'C4 lista blanca: una columna nueva la cambia el owner y el contador, no el manager ni el cajero',
       pg_temp.op('CA', $s$update public.suppliers set zzp257_nueva = 'x' where id = '00000000-0000-4000-8257-00000000f001'$s$) = 'VIA_PREVISTA'
       and pg_temp.op('MA', $s$update public.suppliers set zzp257_nueva = 'x' where id = '00000000-0000-4000-8257-00000000f001'$s$) = 'VIA_PREVISTA'
       and pg_temp.op('CO', $s$update public.suppliers set zzp257_nueva = 'x' where id = '00000000-0000-4000-8257-00000000f001'$s$) = 'ok'
       and pg_temp.op('OW', $s$update public.suppliers set zzp257_nueva = 'x' where id = '00000000-0000-4000-8257-00000000f001'$s$) = 'ok',
       null;
alter table public.suppliers drop column zzp257_nueva;

-- El sistema (postgres / service_role, sin JWT) sigue pudiendo
create function pg_temp.sistema_escribe() returns boolean language plpgsql as $f$
declare n bigint;
begin
  update public.suppliers set created_at = created_at - interval '1 day' where id = '00000000-0000-4000-8257-00000000f001';
  get diagnostics n = row_count;
  return n = 1;
exception when others then
  return false;
end $f$;
insert into _r257 (caso, ok, detalle)
select 'C5 el sistema (sin JWT) sigue escribiendo suppliers, también columnas fuera de la lista blanca', pg_temp.sistema_escribe(), null;

-- P2
insert into _r257 (caso, ok, detalle)
select 'P2 el cajero edita todos los proveedores con la 257 en menos de 500 ms y nada se pierde',
       (select ms from _p2257 where fase = 'despues') < 500
       and (select filas from _p2257 where fase = 'despues') = (select filas from _p2257 where fase = 'antes'),
       (select string_agg(fase || ': ' || filas || ' filas en ' || ms || ' ms', ' · ' order by fase desc) from _p2257);

-- ── 5. Rollback: todo vuelve a ANTES ─────────────────────────────────────────────────────────────────────────
-- @@257R@@   (aquí va el cuerpo de scripts/sql/257_rollback.sql sin begin/commit)
select pg_temp.matriz('rollback');
select pg_temp.casos_fase('rollback', 'antes', 'Z');

delete from public.suppliers where id = '00000000-0000-4000-8257-00000000f001';
insert into _r257 (caso, ok, detalle)
select 'Z9 nada quedó: suppliers y cash_movements idénticos a antes de la batería',
       (select (n, h) from _huella257) = (select (count(*), md5(coalesce(string_agg(to_jsonb(s)::text, ',' order by s.id), ''))) from public.suppliers s)
       and (select (n, h) from _caja257) = (select (count(*), md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), ''))) from public.cash_movements m),
       null;

-- Resultado
select json_agg(json_build_object('caso', caso, 'ok', ok, 'detalle', detalle) order by n) from _r257;

-- ASSERT: cada caso que falla sale como WARNING; si falla alguno o faltan casos, ABORTA con «257-FALLAN: …».
do $$
declare
  r record;
  v_esp constant int := 40;
  v_tot int; v_ok int; v_mal int; v_lista text;
begin
  for r in select caso, detalle from _r257 where ok is not true order by n loop
    raise warning '257 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r257;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '257 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '257 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then raise exception '257-FALLAN: % · pasaron % / fallaron %', v_lista, v_ok, v_mal; end if;
end $$;
rollback;
