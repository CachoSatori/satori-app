-- 250_pruebas · Hora por plato (columnas pedido_*_en, _pos_ndf_instante y pos_ndf_ingestar con las horas).
-- Staging en UNA transacción descartada: aplica la 250, corre los casos, aplica el rollback, comprueba que vuelve todo y
-- termina en ROLLBACK. Nunca prod. Se corre con scripts/sql/250_pruebas.py (--armar imprime el SQL para el conector de
-- staging; --mutar X rompe la 250 a propósito y cada mutación tiene que hacer caer sus casos).
--
-- MARCADORES que llena el runner: «@@250@@» → cuerpo de supabase/migrations/250_pos_lineas_hora_por_plato.sql sin
-- begin/commit (con --mutar, con el arreglo roto); «@@250R@@» → cuerpo de scripts/sql/250_rollback.sql sin begin/commit.
--
-- Todo ficticio: local «zz-prueba-250», facturas 99250xxx, producto «ZZ250». Sin cursor (p_cursor null) ni mesas abiertas
-- (p_open null): no se toca el latido ni el snapshot de nadie.
begin;

create temp table _caja250 on commit drop as
  select count(*) as n, md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')) as huella from public.cash_movements m;
create temp table _lin250 on commit drop as select count(*) as n from public.pos_ndf_ticket_lines;

-- @@250@@   (aquí va el cuerpo de la 250 sin begin/commit)

create temp table _r250 (n serial, caso text, ok boolean, detalle text) on commit drop;

-- un ticket ficticio mínimo (lo que el Edge ya normalizó)
create temp table _t250 on commit drop as
select jsonb_build_object('numero_factura', nf, 'fecha_registra', '2026-12-11T19:42:07-06:00', 'estado', 'C',
                          'canal', 'salon', 'registrado_por', 'salonero', 'con_servicio', true, 'pax_alerta', 'ok',
                          'pax_nativo', 0, 'pax_articulo', 0, 'pax', 0, 'total_fuente', 'provisorio') as t, nf
  from (values ('99250001'), ('99250002'), ('99250003')) v(nf);

-- 01 columnas: cinco timestamptz, nulas y sin default
insert into _r250 (caso, ok, detalle)
select '01 columnas pedido_*_en: timestamptz, nulas, sin default',
       count(*) = 5 and bool_and(data_type = 'timestamp with time zone' and is_nullable = 'YES' and column_default is null),
       string_agg(column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '-'), ', ')
  from information_schema.columns
 where table_schema = 'public' and table_name = 'pos_ndf_ticket_lines' and column_name like 'pedido\_%\_en';

-- 02 ayudante: solo ISO en UTC; lo demás null y nunca error
do $c2$
begin
  insert into _r250 (caso, ok, detalle)
  select '02 _pos_ndf_instante: ISO Z → instante; naive, otra zona, basura y 31-feb → null',
         coalesce(public._pos_ndf_instante('2026-12-12T01:42:07.000Z') = timestamptz '2026-12-11 19:42:07-06', false)
     and coalesce(public._pos_ndf_instante('2026-12-12T01:42:07Z')     = timestamptz '2026-12-11 19:42:07-06', false)
     and public._pos_ndf_instante('2026-12-11 19:42:07') is null
     and public._pos_ndf_instante('2026-12-11T19:42:07-06:00') is null
     and public._pos_ndf_instante('basura') is null
     and public._pos_ndf_instante('2026-02-31T10:00:00.000Z') is null
     and public._pos_ndf_instante('') is null
     and public._pos_ndf_instante(null) is null,
         null;
exception when others then
  insert into _r250 (caso, ok, detalle) values ('02 _pos_ndf_instante: ISO Z → instante; naive, otra zona, basura y 31-feb → null', false, sqlerrm);
end
$c2$;

-- 03 agente nuevo: las cinco horas llegan y quedan (hora CR 19:42 = 01:42 UTC del día siguiente)
do $c3$
declare r jsonb;
begin
  r := public.pos_ndf_ingestar('zz-prueba-250', (select jsonb_agg(t) from _t250 where nf = '99250001'),
    jsonb_build_array(jsonb_build_object('numero_factura', '99250001', 'codigo_producto', 'ZZ250', 'nombre', 'Plato ficticio',
      'cantidad', 1, 'precio', 1000, 'monto', 1000, 'familia', 2,
      'pedido_registra_en', '2026-12-12T01:30:00.000Z', 'pedido_envia_en', '2026-12-12T01:31:00.000Z',
      'pedido_preparando_en', '2026-12-12T01:35:00.000Z', 'pedido_prepara_en', '2026-12-12T01:42:07.000Z',
      'pedido_sirve_en', '2026-12-12T01:45:00.000Z')), null, null);
  insert into _r250 (caso, ok, detalle)
  select '03 agente nuevo: las cinco horas se guardan tal cual (instante, no hora de pared)',
         (r ->> 'lineas')::int = 1
     and l.pedido_registra_en   = timestamptz '2026-12-11 19:30:00-06'
     and l.pedido_envia_en      = timestamptz '2026-12-11 19:31:00-06'
     and l.pedido_preparando_en = timestamptz '2026-12-11 19:35:00-06'
     and l.pedido_prepara_en    = timestamptz '2026-12-11 19:42:07-06'
     and l.pedido_sirve_en      = timestamptz '2026-12-11 19:45:00-06',
         r::text || ' · ' || to_jsonb(l)::text
    from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
   where t.local = 'zz-prueba-250' and t.numero_factura = '99250001';
exception when others then
  insert into _r250 (caso, ok, detalle) values ('03 agente nuevo: las cinco horas se guardan tal cual (instante, no hora de pared)', false, sqlerrm);
end
$c3$;

-- 04 agente viejo (sin las claves): la venta entra igual, horas en null
do $c4$
declare r jsonb;
begin
  r := public.pos_ndf_ingestar('zz-prueba-250', (select jsonb_agg(t) from _t250 where nf = '99250002'),
    jsonb_build_array(jsonb_build_object('numero_factura', '99250002', 'codigo_producto', 'ZZ250', 'nombre', 'Plato ficticio',
      'cantidad', 2, 'precio', 1000, 'monto', 2000, 'familia', 2, 'usuario_registra', '900')), null, null);
  insert into _r250 (caso, ok, detalle)
  select '04 agente viejo sin horas: ticket y línea entran, las cinco horas null',
         (r ->> 'tickets')::int = 1 and (r ->> 'lineas')::int = 1 and l.monto = 2000 and l.usuario_registra = '900'
     and num_nonnulls(l.pedido_registra_en, l.pedido_envia_en, l.pedido_preparando_en, l.pedido_prepara_en, l.pedido_sirve_en) = 0,
         r::text || ' · ' || to_jsonb(l)::text
    from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
   where t.local = 'zz-prueba-250' and t.numero_factura = '99250002';
exception when others then
  insert into _r250 (caso, ok, detalle) values ('04 agente viejo sin horas: ticket y línea entran, las cinco horas null', false, sqlerrm);
end
$c4$;

-- 05 valores raros: no tumban el lote, entran null (y los buenos del mismo lote quedan)
do $c5$
declare r jsonb;
begin
  r := public.pos_ndf_ingestar('zz-prueba-250', (select jsonb_agg(t) from _t250 where nf = '99250003'),
    jsonb_build_array(jsonb_build_object('numero_factura', '99250003', 'codigo_producto', 'ZZ250', 'nombre', 'Plato ficticio',
      'cantidad', 1, 'precio', 1000, 'monto', 1000, 'familia', 2,
      'pedido_registra_en', 'basura', 'pedido_envia_en', '2026-02-31T10:00:00.000Z',
      'pedido_preparando_en', '2026-12-11 19:35:00', 'pedido_prepara_en', 12345,
      'pedido_sirve_en', '2026-12-12T01:45:00.000Z')), null, null);
  insert into _r250 (caso, ok, detalle)
  select '05 valores raros: el lote entra, los raros null, el bueno queda',
         (r ->> 'lineas')::int = 1
     and num_nonnulls(l.pedido_registra_en, l.pedido_envia_en, l.pedido_preparando_en, l.pedido_prepara_en) = 0
     and l.pedido_sirve_en = timestamptz '2026-12-11 19:45:00-06',
         r::text || ' · ' || to_jsonb(l)::text
    from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
   where t.local = 'zz-prueba-250' and t.numero_factura = '99250003';
exception when others then
  insert into _r250 (caso, ok, detalle) values ('05 valores raros: el lote entra, los raros null, el bueno queda', false, sqlerrm);
end
$c5$;

-- 06 reingesta: las líneas se reemplazan enteras (082); reingestar sin horas las deja en null (sin duplicar)
do $c6$
begin
  perform public.pos_ndf_ingestar('zz-prueba-250', (select jsonb_agg(t) from _t250 where nf = '99250001'),
    jsonb_build_array(jsonb_build_object('numero_factura', '99250001', 'codigo_producto', 'ZZ250', 'nombre', 'Plato ficticio',
      'cantidad', 1, 'precio', 1000, 'monto', 1000, 'familia', 2)), null, null);
  insert into _r250 (caso, ok, detalle)
  select '06 reingesta reemplaza: una sola línea, horas null',
         count(*) = 1 and bool_and(l.pedido_envia_en is null), count(*)::text
    from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
   where t.local = 'zz-prueba-250' and t.numero_factura = '99250001';
exception when others then
  insert into _r250 (caso, ok, detalle) values ('06 reingesta reemplaza: una sola línea, horas null', false, sqlerrm);
end
$c6$;

-- 07 permisos: nadie de la API ejecuta la ingesta ni el ayudante; service_role sí la ingesta; misma firma y DEFINER
insert into _r250 (caso, ok, detalle)
select '07 permisos y firma: anon/authenticated sin execute; service_role con execute; SECURITY DEFINER; search_path',
       not has_function_privilege('anon', 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)', 'execute')
   and not has_function_privilege('authenticated', 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)', 'execute')
   and has_function_privilege('service_role', 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)', 'execute')
   and not has_function_privilege('anon', 'public._pos_ndf_instante(text)', 'execute')
   and not has_function_privilege('authenticated', 'public._pos_ndf_instante(text)', 'execute')
   and p.prosecdef and p.proconfig @> array['search_path=public, pg_temp'],
       coalesce(array_to_string(p.proconfig, ';'), '-')
  from pg_proc p where p.oid = 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)'::regprocedure;

-- 08 lo demás no cambia: caja intacta; las líneas de otros locales siguen iguales en cantidad
insert into _r250 (caso, ok, detalle)
select '08 caja intacta y solo se sumaron las líneas ficticias',
       (select (n, huella) from _caja250) = (select (count(*), md5(coalesce(string_agg(to_jsonb(m)::text, ',' order by m.id), '')))
                                               from public.cash_movements m)
   and (select count(*) from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
         where t.local <> 'zz-prueba-250') = (select n from _lin250),
       null;

-- 09 rollback: se niega con horas guardadas (caso 05 dejó una); con «forzar» vuelve a la 082 y saca columnas y ayudante
do $c9$
declare v_freno boolean := false; v_msg text;
begin
  begin
    execute $rb250$
-- @@250R@@
$rb250$;
    v_msg := 'el rollback corrió sin frenar';
  exception when others then
    v_freno := sqlerrm like '%horas guardadas%';
    v_msg := sqlerrm;
  end;
  insert into _r250 (caso, ok, detalle) values ('09a rollback se frena si hay horas guardadas', v_freno, v_msg);
end
$c9$;
set local satori.rollback_250 = 'forzar';
do $c9b$
begin
  execute $rb250$
-- @@250R@@
$rb250$;
exception when others then
  insert into _r250 (caso, ok, detalle) values ('09b0 el rollback con forzar no corrió', false, sqlerrm);
end
$c9b$;
insert into _r250 (caso, ok, detalle)
select '09b rollback con forzar: sin columnas, sin ayudante, pos_ndf_ingestar = 082',
       not exists (select 1 from information_schema.columns where table_schema = 'public'
                    and table_name = 'pos_ndf_ticket_lines' and column_name like 'pedido\_%\_en')
   and to_regprocedure('public._pos_ndf_instante(text)') is null
   and (select md5(regexp_replace(prosrc, '\s', '', 'g')) from pg_proc
         where oid = 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)'::regprocedure) = '6f1b15b829c3cbb24e81af793cc127f4',
       null;

-- casos esperados: 10
do $$
declare r record; v_tot int; v_ok int; v_mal int; v_lista text; v_esp constant int := 10;
begin
  for r in select caso, detalle from _r250 where ok is not true order by n loop
    raise warning '250 FALLA % — %', r.caso, left(coalesce(r.detalle, '(sin detalle)'), 600);
  end loop;
  select count(*), count(*) filter (where ok is true), string_agg(split_part(caso, ' ', 1), ',' order by n) filter (where ok is not true)
    into v_tot, v_ok, v_lista from _r250;
  v_mal := v_tot - v_ok;
  if v_tot <> v_esp then
    raise warning '250 FALLA cantidad: se esperaban % casos y hay % (NO PROBADO)', v_esp, v_tot;
    v_mal := v_mal + greatest(v_esp - v_tot, 1);
    v_lista := concat_ws(',', v_lista, 'cantidad');
  end if;
  raise notice '250 RESUMEN: pasaron % / fallaron % de %', v_ok, v_mal, v_esp;
  if v_mal > 0 then
    raise exception '250-FALLAN: % · pasaron % / fallaron % · %', v_lista, v_ok, v_mal,
      (select string_agg(caso || ' → ' || left(coalesce(detalle, '-'), 300), ' | ' order by n) from _r250 where ok is not true);
  end if;
  -- con todo verde también se aborta: así el conector muestra el veredicto y nada queda en staging
  raise exception '250-OK: pasaron % de %', v_ok, v_esp;
end $$;
rollback;
