-- restaurar_dia_borrado · reparación de DATOS (no es migración: no cambia esquema ni entra al ledger).
--
-- Para qué: deshacer un «Borrar TODO el día» (discardDiaCompleto, src/shared/api/cash.ts) hecho por error. Ese botón
-- borra los movimientos uno por uno por delete_movement_cascade (deja snapshot en movement_deletions con la nota
-- «Borrado de día completo AAAA-MM-DD»), y después borra con un delete crudo el cierre y los turnos de esa fecha
-- (los turnos NO dejan snapshot).
--
-- Qué hace rd_restaurar (todo en la transacción de quien llama; si una guarda falla, aborta y no queda nada):
--   1. Toma las filas de movement_deletions de esa fecha y local y exige que sean exactamente p_esperados (TODAS las
--      del borrado, también las que se excluyen). Aborta si alguna trae inventario o créditos en su snapshot (la
--      reposición de eso no está cubierta: a mano).
--      p_excluir (uuid[] de movimientos): no se restauran ni se marcan; cada id tiene que ser de este borrado.
--      Guarda del GEMELO: aborta si un movimiento a restaurar tiene un gemelo vivo (otro id, mismo local, misma fecha
--      CR —la del turno, o la de created_at en hora CR si no tiene turno—, mismo tipo, monto y descripción). Es el caso
--      de un pago que alguien ya volvió a cargar a mano después del borrado: restaurarlo lo duplicaría. Se excluye.
--   2. Recrea el turno con el MISMO id desde p_turno (fila COMPLETA de cash_sessions en jsonb, todas las columnas:
--      el turno no tiene snapshot, así que sus valores los arma quien prepara el pase). Si ya existe igual, no hace
--      nada; si existe distinto, aborta. Si hay OTRO turno de esa fecha y local, aborta (no deja dos turnos).
--   3. Reinserta cada movimiento con su MISMO id y TODAS las columnas del snapshot (attachments, created_by,
--      created_at, updated_at, status, location_id…). Si ya existe igual, lo salta; si existe distinto o su
--      client_op_id lo usa otro movimiento, aborta. Exige que el snapshot tenga exactamente las columnas de hoy.
--   4. Tarea de inventario (mercadería): la cascada la dejó DESCARTADA/'cascade' con cash_movement_id nulo (FK SET
--      NULL). Se re-enlaza ESA tarea (misma hora de descarte que el borrado, mismo monto y proveedor) en la misma
--      sentencia del insert, así el trigger cash_movements_unif no crea una segunda. Estado: COMPLETADA si tenía
--      completed_at, EN_REVISION si tenía claimed_at, si no PENDIENTE. Si hay más de una candidata, aborta.
--   5. Facturas (documents): la cascada no las borra en la práctica (el FK pone linked_movement_id en nulo antes de
--      su fase 8), quedan sueltas. p_docs = [{"document_id": …, "movement_id": …}] las re-enlaza, con guardas: el
--      documento existe, está suelto (o ya enlazado a ese mismo), lo cargó el mismo usuario, se creó entre la hora
--      del movimiento y 15 minutos después, es el MÁS CERCANO de ese usuario en esa ventana (entre los sueltos o los de
--      este borrado) y, si su raw_json trae «total» numérico, el total es el monto del movimiento (₡ o $).
--      Cada documento y cada movimiento, una sola vez.
--   6. Rastro: movement_deletions no tiene columna de «restaurado». A la nota de cada fila se le AGREGA p_marca
--      (tiene que empezar con « · RESTAURADO»); el texto original queda entero adelante. No se borra ninguna fila.
--
-- rd_deshacer es la vuelta atrás: saca exactamente lo que puso rd_restaurar (por la marca), con guardas: aborta si
-- un movimiento restaurado cambió, si el turno tiene movimientos que no son de la restauración o si alguien ya
-- trabajó una tarea de inventario; con p_esperados, aborta si las filas marcadas no son exactamente esas (así una
-- marca que no calza no termina en «nada que deshacer» + commit callado). Devuelve tareas a DESCARTADA/'cascade' con
-- la hora y el usuario del borrado original, suelta las facturas (lo hace el FK al borrar), borra el turno recreado y
-- quita la marca. Al final comprueba que no quedó ningún movimiento, que el turno ya no está y que se desmarcó todo.
--
-- NO toca: otros turnos (p. ej. uno abierto de otro día), cierres (cash_cierres_dia), propinas (tip_*), asientos.
-- Movimiento 'operativa' + 'aprobado' + cuenta: al reinsertarlo el trigger postea un asiento NUEVO (el viejo quedó
-- revertido por la cascada) → el libro queda bien; el resumen lo cuenta en «asientos_nuevos».
--
-- Uso (SQL editor o Management API, como dueño de las tablas; una sola sesión):
--   begin;
--   <este archivo entero>                     -- crea las funciones en pg_temp (mueren con la sesión)
--   select pg_temp.rd_restaurar(date 'AAAA-MM-DD', 'local', <n filas del borrado>, '<turno jsonb>'::jsonb,
--                               '<docs jsonb>'::jsonb, ' · RESTAURADO <fecha y hora CR> (<motivo>)',
--                               array['<id a excluir>']::uuid[]);      -- p_excluir es opcional
--   select pg_temp.rd_deshacer(date 'AAAA-MM-DD', 'local', '<turno id>', '<marca>', <n restaurados>);
--   <verificaciones>
--   commit;   -- o rollback;
-- Prueba: scripts/sql/datos/restaurar_dia_borrado_prueba.sql (staging, termina en ROLLBACK).

create or replace function pg_temp.rd_restaurar(
  p_fecha date, p_local text, p_esperados int, p_turno jsonb, p_docs jsonb, p_marca text,
  p_excluir uuid[] default '{}'
) returns jsonb
language plpgsql
as $rd$
declare
  v_nota      text := 'Borrado de día completo ' || p_fecha::text;
  v_n         int;
  v_d         record;
  v_snap      jsonb;
  v_esperado  jsonb;
  v_actual    jsonb;
  v_turno_id  uuid;
  v_sesiones  uuid[];
  v_cols_m    text[];
  v_cols_s    text[];
  v_irt       uuid;
  v_irt_n     int;
  v_doc       record;
  v_mov       jsonb;
  v_gemelos   text;
  v_cerca     uuid;
  v_total     numeric;
  r_excl      int := 0;
  r_turno     text := 'sin turno';
  r_mov_ins   int := 0;
  r_mov_ya    int := 0;
  r_irt_rel   int := 0;
  r_irt_nueva int := 0;
  r_docs      int := 0;
  r_docs_ya   int := 0;
  r_marcas    int := 0;
  r_asientos  int := 0;
begin
  if p_fecha is null or coalesce(btrim(p_local), '') = '' or p_esperados is null or p_esperados < 1 then
    raise exception 'RD-PARAM: fecha, local y cantidad esperada (>=1) son obligatorios';
  end if;
  if p_marca is null or p_marca not like ' · RESTAURADO%' then
    raise exception 'RD-PARAM: la marca tiene que empezar con « · RESTAURADO»';
  end if;
  p_docs := coalesce(p_docs, '[]'::jsonb);
  p_excluir := coalesce(p_excluir, '{}');
  if jsonb_typeof(p_docs) <> 'array' then raise exception 'RD-PARAM: p_docs tiene que ser un arreglo'; end if;

  select array_agg(column_name::text order by column_name) into v_cols_m
    from information_schema.columns where table_schema = 'public' and table_name = 'cash_movements';
  select array_agg(column_name::text order by column_name) into v_cols_s
    from information_schema.columns where table_schema = 'public' and table_name = 'cash_sessions';

  -- 1 · auditoría del borrado (sin marcar o ya marcadas por una corrida anterior)
  create temp table if not exists _rd_filas (del_id uuid, mov_id uuid, deleted_at timestamptz, deleted_by uuid,
                                             snap jsonb) on commit drop;
  truncate _rd_filas;
  insert into _rd_filas
  select d.id, (d.movement_snapshot->>'id')::uuid, d.deleted_at, d.deleted_by, d.movement_snapshot
    from public.movement_deletions d
   where (d.note = v_nota or d.note like v_nota || ' · RESTAURADO%')
     and d.movement_snapshot->>'location_id' = p_local;
  select count(*) into v_n from _rd_filas;
  if v_n <> p_esperados then
    raise exception 'RD-CANTIDAD: hay % filas de borrado de % en %, se esperaban %', v_n, p_fecha, p_local, p_esperados;
  end if;
  if (select count(distinct mov_id) from _rd_filas) <> v_n then
    raise exception 'RD-DUPLICADO: un mismo movimiento aparece en más de una fila de borrado';
  end if;
  if exists (select 1 from public.movement_deletions d join _rd_filas f on f.del_id = d.id
              where coalesce(jsonb_array_length(d.inventory_snapshot), 0) > 0
                 or coalesce(jsonb_array_length(d.credit_applications_snapshot), 0) > 0) then
    raise exception 'RD-NO-CUBIERTO: hay snapshots con inventario o créditos; esa reposición se hace a mano';
  end if;
  if exists (select 1 from _rd_filas f
              where (select array_agg(k order by k) from jsonb_object_keys(f.snap) k) is distinct from v_cols_m) then
    raise exception 'RD-COLUMNAS: un snapshot no tiene exactamente las columnas de cash_movements de hoy';
  end if;

  -- 1b · exclusiones (no se restauran ni se marcan)
  if exists (select 1 from unnest(p_excluir) x where x is null or x not in (select mov_id from _rd_filas)) then
    raise exception 'RD-EXCLUIR: un id de p_excluir no es un movimiento de este borrado';
  end if;
  if exists (select 1 from public.movement_deletions d join _rd_filas f on f.del_id = d.id
              where f.mov_id = any (p_excluir) and d.note <> v_nota) then
    raise exception 'RD-EXCLUIR-YA: un movimiento a excluir ya fue restaurado por una corrida anterior (deshacer primero)';
  end if;
  delete from _rd_filas where mov_id = any (p_excluir);
  get diagnostics r_excl = row_count;
  if not exists (select 1 from _rd_filas) then
    raise exception 'RD-EXCLUIR: no queda nada para restaurar';
  end if;

  -- 1c · gemelo vivo: otro movimiento con la misma fecha CR, local, tipo, monto y descripción
  select string_agg(format('%s ~ %s', f.mov_id, m.id), ', ' order by f.mov_id, m.id) into v_gemelos
    from _rd_filas f
    join public.cash_movements m
      on m.location_id = p_local
     and m.movement_type::text = f.snap->>'movement_type'
     and m.amount_crc = (f.snap->>'amount_crc')::numeric
     and m.description is not distinct from f.snap->>'description'
     and m.id not in (select r.mov_id from _rd_filas r)
    left join public.cash_sessions s on s.id = m.session_id
   where coalesce(s.session_date, (m.created_at at time zone 'America/Costa_Rica')::date) = p_fecha;
  if v_gemelos is not null then
    raise exception 'RD-GEMELO: hay movimientos vivos iguales a uno a restaurar (restaurado ~ vivo: %); excluirlo con p_excluir o sacar el vivo', v_gemelos;
  end if;

  -- 2 · turno
  select array_agg(distinct (snap->>'session_id')::uuid) filter (where snap->>'session_id' is not null)
    into v_sesiones from _rd_filas;
  if coalesce(array_length(v_sesiones, 1), 0) > 1 then
    raise exception 'RD-TURNOS: los movimientos son de más de un turno (%); el script recrea uno solo', v_sesiones;
  end if;
  if coalesce(array_length(v_sesiones, 1), 0) = 1 then
    if p_turno is null then
      if not exists (select 1 from public.cash_sessions where id = v_sesiones[1]) then
        raise exception 'RD-TURNO-FALTA: los movimientos son del turno % que no existe y no se pasó p_turno', v_sesiones[1];
      end if;
    else
      if (select array_agg(k order by k) from jsonb_object_keys(p_turno) k) is distinct from v_cols_s then
        raise exception 'RD-TURNO-COLUMNAS: p_turno tiene que traer exactamente las columnas de cash_sessions';
      end if;
      v_turno_id := (p_turno->>'id')::uuid;
      if v_turno_id is distinct from v_sesiones[1] then
        raise exception 'RD-TURNO-ID: p_turno.id (%) no es el turno de los snapshots (%)', v_turno_id, v_sesiones[1];
      end if;
      if (p_turno->>'session_date')::date is distinct from p_fecha or p_turno->>'location_id' is distinct from p_local then
        raise exception 'RD-TURNO-FECHA: p_turno no es de % en %', p_fecha, p_local;
      end if;
      v_esperado := to_jsonb(jsonb_populate_record(null::public.cash_sessions, p_turno));
      select to_jsonb(s) into v_actual from public.cash_sessions s where s.id = v_turno_id;
      if v_actual is not null then
        if v_actual <> v_esperado then
          raise exception 'RD-TURNO-DISTINTO: el turno % ya existe con otros datos', v_turno_id;
        end if;
        r_turno := 'ya estaba';
      else
        if exists (select 1 from public.cash_sessions s
                    where s.session_date = p_fecha and s.location_id = p_local and s.id <> v_turno_id) then
          raise exception 'RD-TURNO-OTRO: ya hay otro turno de % en %; no se crea un segundo', p_fecha, p_local;
        end if;
        insert into public.cash_sessions select (jsonb_populate_record(null::public.cash_sessions, p_turno)).*;
        r_turno := 'recreado';
      end if;
    end if;
  end if;

  -- 3 y 4 · movimientos (+ su tarea de inventario en la misma sentencia)
  for v_d in select * from _rd_filas order by (snap->>'created_at')::timestamptz, mov_id loop
    v_esperado := to_jsonb(jsonb_populate_record(null::public.cash_movements, v_d.snap));
    select to_jsonb(m) into v_actual from public.cash_movements m where m.id = v_d.mov_id;
    if v_actual is not null then
      if v_actual <> v_esperado then
        raise exception 'RD-MOV-DISTINTO: el movimiento % ya existe con otros datos', v_d.mov_id;
      end if;
      r_mov_ya := r_mov_ya + 1;
      continue;
    end if;
    if v_d.snap->>'client_op_id' is not null and exists (
         select 1 from public.cash_movements m
          where m.client_op_id = (v_d.snap->>'client_op_id')::uuid and m.id <> v_d.mov_id) then
      raise exception 'RD-CLIENT-OP: el client_op_id del movimiento % ya lo usa otro', v_d.mov_id;
    end if;

    select count(*), min(t.id::text)::uuid into v_irt_n, v_irt
      from public.inventory_review_task t
     where t.cash_movement_id is null and t.status = 'DESCARTADA' and t.discard_reason = 'cascade'
       and t.discarded_at = v_d.deleted_at
       and t.amount_crc = (v_d.snap->>'amount_crc')::numeric
       and t.supplier_id is not distinct from (v_d.snap->>'supplier_id')::uuid;
    if v_irt_n > 1 then
      raise exception 'RD-TAREA: % tareas candidatas para el movimiento %', v_irt_n, v_d.mov_id;
    end if;

    with rel as (
      update public.inventory_review_task t
         set cash_movement_id = v_d.mov_id,
             status = case when t.completed_at is not null then 'COMPLETADA'
                           when t.claimed_at   is not null then 'EN_REVISION' else 'PENDIENTE' end,
             discarded_by = null, discarded_at = null, discard_reason = null
       where t.id = v_irt
      returning t.id)
    insert into public.cash_movements select (jsonb_populate_record(null::public.cash_movements, v_d.snap)).*;
    r_mov_ins := r_mov_ins + 1;
    if v_irt is not null then r_irt_rel := r_irt_rel + 1; end if;

    if v_d.snap->>'classification' = 'mercaderia' then
      select count(*) into v_irt_n from public.inventory_review_task t
       where t.cash_movement_id = v_d.mov_id and t.status in ('PENDIENTE','EN_REVISION','COMPLETADA');
      if v_irt_n <> 1 then
        raise exception 'RD-TAREA-ACTIVA: el movimiento % quedó con % tareas activas', v_d.mov_id, v_irt_n;
      end if;
      if v_irt is null then r_irt_nueva := r_irt_nueva + 1; end if;
    end if;
    if v_d.snap->>'classification' = 'operativa' and v_d.snap->>'status' = 'aprobado'
       and v_d.snap->>'account_id' is not null then
      r_asientos := r_asientos + 1;
    end if;
  end loop;

  if (select count(*) from public.cash_movements m where m.id in (select mov_id from _rd_filas)) <> v_n - r_excl then
    raise exception 'RD-FALTAN: no quedaron los % movimientos', v_n - r_excl;
  end if;

  -- 5 · facturas
  if (select count(distinct e->>'document_id') from jsonb_array_elements(p_docs) e) <> jsonb_array_length(p_docs)
     or (select count(distinct e->>'movement_id') from jsonb_array_elements(p_docs) e) <> jsonb_array_length(p_docs) then
    raise exception 'RD-DOCS: cada documento y cada movimiento puede aparecer una sola vez en p_docs';
  end if;
  for v_doc in
    select (e->>'document_id')::uuid as doc_id, (e->>'movement_id')::uuid as mov_id from jsonb_array_elements(p_docs) e
  loop
    select snap into v_mov from _rd_filas where mov_id = v_doc.mov_id;
    if v_mov is null then
      raise exception 'RD-DOC-MOV: el movimiento % de p_docs no es de este borrado', v_doc.mov_id;
    end if;
    select to_jsonb(d) into v_actual from public.documents d where d.id = v_doc.doc_id;
    if v_actual is null then
      raise exception 'RD-DOC-FALTA: el documento % no existe', v_doc.doc_id;
    end if;
    if (v_actual->>'linked_movement_id')::uuid = v_doc.mov_id then
      r_docs_ya := r_docs_ya + 1;
      continue;
    end if;
    if v_actual->>'linked_movement_id' is not null then
      raise exception 'RD-DOC-OTRO: el documento % está enlazado a otro movimiento', v_doc.doc_id;
    end if;
    if v_actual->>'created_by' is distinct from v_mov->>'created_by'
       or (v_actual->>'created_at')::timestamptz < (v_mov->>'created_at')::timestamptz
       or (v_actual->>'created_at')::timestamptz > (v_mov->>'created_at')::timestamptz + interval '15 minutes' then
      raise exception 'RD-DOC-NO-CALZA: el documento % no es del mismo usuario o no se creó junto al movimiento %',
        v_doc.doc_id, v_doc.mov_id;
    end if;
    if jsonb_typeof(v_actual->'raw_json'->'total') = 'number' then
      v_total := (v_actual->'raw_json'->>'total')::numeric;
      if v_total is distinct from (v_mov->>'amount_crc')::numeric
         and v_total is distinct from (v_mov->>'amount_usd')::numeric then
        raise exception 'RD-DOC-MONTO: el total del documento % (%) no es el monto del movimiento %',
          v_doc.doc_id, v_total, v_doc.mov_id;
      end if;
    end if;
    select d.id into v_cerca
      from public.documents d
     where d.created_by is not distinct from (v_mov->>'created_by')::uuid
       and d.created_at >= (v_mov->>'created_at')::timestamptz
       and d.created_at <= (v_mov->>'created_at')::timestamptz + interval '15 minutes'
       and (d.linked_movement_id is null or d.linked_movement_id in (select mov_id from _rd_filas))
     order by d.created_at, d.id
     limit 1;
    if v_cerca is distinct from v_doc.doc_id then
      raise exception 'RD-DOC-NO-CERCANA: el documento % no es el más cercano al movimiento % (lo es %)',
        v_doc.doc_id, v_doc.mov_id, v_cerca;
    end if;
    update public.documents set linked_movement_id = v_doc.mov_id where id = v_doc.doc_id;
    r_docs := r_docs + 1;
  end loop;

  -- 6 · rastro en la nota (se agrega; el texto original queda)
  update public.movement_deletions d set note = d.note || p_marca
   where d.id in (select del_id from _rd_filas) and d.note = v_nota;
  get diagnostics r_marcas = row_count;

  return jsonb_build_object('fecha', p_fecha, 'local', p_local, 'turno', r_turno, 'turno_id', v_turno_id,
    'excluidos', r_excl,
    'movimientos_insertados', r_mov_ins, 'movimientos_ya_estaban', r_mov_ya,
    'tareas_reenlazadas', r_irt_rel, 'tareas_nuevas', r_irt_nueva, 'asientos_nuevos', r_asientos,
    'docs_enlazados', r_docs, 'docs_ya_estaban', r_docs_ya, 'notas_marcadas', r_marcas);
end
$rd$;

create or replace function pg_temp.rd_deshacer(
  p_fecha date, p_local text, p_turno_id uuid, p_marca text, p_esperados int default null
) returns jsonb
language plpgsql
as $rd$
declare
  v_nota  text := 'Borrado de día completo ' || p_fecha::text;
  v_d     record;
  v_actual jsonb;
  r_mov   int := 0;
  r_irt   int := 0;
  r_turno text := 'no se tocó';
  r_notas int := 0;
  v_n     int;
begin
  if p_marca is null or p_marca not like ' · RESTAURADO%' then
    raise exception 'RD-PARAM: la marca tiene que empezar con « · RESTAURADO»';
  end if;
  create temp table if not exists _rd_des (del_id uuid, mov_id uuid, deleted_at timestamptz, deleted_by uuid,
                                           snap jsonb) on commit drop;
  truncate _rd_des;
  insert into _rd_des
  select d.id, (d.movement_snapshot->>'id')::uuid, d.deleted_at, d.deleted_by, d.movement_snapshot
    from public.movement_deletions d
   where d.note = v_nota || p_marca and d.movement_snapshot->>'location_id' = p_local;
  select count(*) into v_n from _rd_des;
  if p_esperados is not null and v_n <> p_esperados then
    raise exception 'RD-DES-CANTIDAD: hay % filas con esa marca en % / %, se esperaban %', v_n, p_fecha, p_local, p_esperados;
  end if;
  if v_n = 0 then
    return jsonb_build_object('estado', 'nada que deshacer');
  end if;

  for v_d in select * from _rd_des loop
    select to_jsonb(m) into v_actual from public.cash_movements m where m.id = v_d.mov_id;
    if v_actual is not null and v_actual <> to_jsonb(jsonb_populate_record(null::public.cash_movements, v_d.snap)) then
      raise exception 'RD-DES-CAMBIO: el movimiento % cambió después de restaurarlo; no se deshace', v_d.mov_id;
    end if;
  end loop;
  if p_turno_id is not null and exists (
       select 1 from public.cash_movements m
        where m.session_id = p_turno_id and m.id not in (select mov_id from _rd_des)) then
    raise exception 'RD-DES-TURNO: el turno % tiene movimientos que no son de la restauración', p_turno_id;
  end if;
  if exists (select 1 from public.inventory_review_task t
              where t.cash_movement_id in (select mov_id from _rd_des)
                and t.status in ('PENDIENTE','EN_REVISION','COMPLETADA')
                and (t.status <> 'PENDIENTE' or t.claimed_at is not null or t.completed_at is not null)) then
    raise exception 'RD-DES-TAREA: alguien ya trabajó una tarea de inventario; deshacer a mano';
  end if;

  update public.inventory_review_task t
     set status = 'DESCARTADA', discarded_by = d.deleted_by, discarded_at = d.deleted_at, discard_reason = 'cascade'
    from _rd_des d
   where t.cash_movement_id = d.mov_id and t.status = 'PENDIENTE';
  get diagnostics r_irt = row_count;

  delete from public.cash_movements where id in (select mov_id from _rd_des);   -- FK: tareas y facturas quedan sueltas
  get diagnostics r_mov = row_count;

  if p_turno_id is not null then
    delete from public.cash_sessions s
     where s.id = p_turno_id and s.session_date = p_fecha and s.location_id = p_local
       and not exists (select 1 from public.cash_movements m where m.session_id = s.id);
    if found then r_turno := 'borrado'; end if;
  end if;

  update public.movement_deletions set note = v_nota where id in (select del_id from _rd_des);
  get diagnostics r_notas = row_count;

  -- chequeos al final: no queda nada de lo restaurado
  if exists (select 1 from public.cash_movements where id in (select mov_id from _rd_des)) then
    raise exception 'RD-DES-QUEDAN: quedaron movimientos restaurados';
  end if;
  if p_turno_id is not null and exists (select 1 from public.cash_sessions where id = p_turno_id) then
    raise exception 'RD-DES-TURNO-QUEDA: el turno % sigue', p_turno_id;
  end if;
  if r_notas <> v_n or exists (select 1 from public.movement_deletions where note = v_nota || p_marca) then
    raise exception 'RD-DES-NOTAS: no se desmarcaron las % filas', v_n;
  end if;

  return jsonb_build_object('movimientos_sacados', r_mov, 'tareas_descartadas', r_irt, 'turno', r_turno,
                            'notas_desmarcadas', r_notas);
end
$rd$;
