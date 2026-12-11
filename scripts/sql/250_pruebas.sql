-- Batería de la 250 (hora por plato). STAGING, transacción descartada:
--   begin; <supabase/migrations/250_pos_ndf_hora_por_plato.sql>; <este archivo>; rollback;
-- Devuelve UNA fila: «con 250: BATERIA_OK | mutación …: CAE … | mutación …: CAE …». Cualquier SOBREVIVE o FALLA = rojo.
-- Local ficticio 'prueba-250', números ficticios; el cursor NO se escribe (p_cursor null). Corrido 11-dic-2026 en
-- hwiatgicyyqyezqwldia: BATERIA_OK, las dos mutaciones caen (T4 y T2).
create temp table _res(r text);
create or replace function pg_temp.bateria() returns void language plpgsql as $b$
declare
  r jsonb; v_id uuid; l record; n int;
  tk jsonb;
begin
  delete from public.pos_ndf_ticket_lines where ticket_id in (select id from public.pos_ndf_tickets where local='prueba-250');
  delete from public.pos_ndf_tickets where local='prueba-250';
  -- Tickets de prueba: la FORMA de un ticket real de la base (todas las columnas NOT NULL), con números ficticios.
  select jsonb_build_array(
           to_jsonb(t) - 'id' - 'local' || jsonb_build_object('numero_factura','990000001','fecha_registra','2026-12-10T19:00:00-06:00'),
           to_jsonb(t) - 'id' - 'local' || jsonb_build_object('numero_factura','990000002','fecha_registra','2026-12-10T19:10:00-06:00'))
    into tk from public.pos_ndf_tickets t where t.estado = 'C' limit 1;
  if tk is null then raise exception 'T0: no hay un ticket de referencia en la base'; end if;
  -- T1: cinco columnas timestamptz, nulas, sin default
  select count(*) into n from information_schema.columns
   where table_schema='public' and table_name='pos_ndf_ticket_lines'
     and column_name in ('comandada_en','enviada_cocina_en','preparando_en','lista_en','servida_en')
     and data_type='timestamp with time zone' and is_nullable='YES' and column_default is null;
  if n <> 5 then raise exception 'T1: columnas 250 = % (esperado 5)', n; end if;

  r := public.pos_ndf_ingestar('prueba-250', tk, jsonb_build_array(
    -- línea nueva con las cinco horas
    jsonb_build_object('numero_factura','990000001','codigo_producto','100','nombre','X','cantidad',1,'monto',1000,
      'comandada_en','2026-12-11T01:05:00.000Z','enviada_cocina_en','2026-12-10T19:05:10-06:00',
      'preparando_en','2026-12-11T01:08:00.000Z','lista_en','2026-12-11T01:20:00.000Z','servida_en','2026-12-11T01:22:30.000Z'),
    -- línea de un puente/Edge viejo: sin las claves
    jsonb_build_object('numero_factura','990000001','codigo_producto','200','nombre','Y','cantidad',1,'monto',500),
    -- basura y naive sin zona: null, el lote NO se cae
    jsonb_build_object('numero_factura','990000002','codigo_producto','300','nombre','Z','cantidad',1,'monto',700,
      'comandada_en','2026-12-10 19:05:00','enviada_cocina_en','basura','preparando_en','','lista_en','2026-02-31T10:00:00Z',
      'servida_en','2026-12-11T01:30:00Z')
  ), null, null);
  if (r->>'tickets')::int <> 2 or (r->>'lineas')::int <> 3 then raise exception 'T2: resultado %', r; end if;

  select id into v_id from public.pos_ndf_tickets where local='prueba-250' and numero_factura='990000001';
  -- T2: las cinco horas guardadas, en el instante correcto
  select * into l from public.pos_ndf_ticket_lines where ticket_id=v_id and codigo_producto='100';
  if l.comandada_en is distinct from '2026-12-10 19:05:00-06'::timestamptz
     or l.enviada_cocina_en is distinct from '2026-12-10 19:05:10-06'::timestamptz
     or l.preparando_en is distinct from '2026-12-10 19:08:00-06'::timestamptz
     or l.lista_en is distinct from '2026-12-10 19:20:00-06'::timestamptz
     or l.servida_en is distinct from '2026-12-10 19:22:30-06'::timestamptz then
    raise exception 'T2: horas guardadas mal: % % % % %', l.comandada_en, l.enviada_cocina_en, l.preparando_en, l.lista_en, l.servida_en;
  end if;
  if l.monto <> 1000 then raise exception 'T2: monto tocado'; end if;

  -- T3: línea sin claves (puente viejo) → las cinco en null, el resto igual
  select * into l from public.pos_ndf_ticket_lines where ticket_id=v_id and codigo_producto='200';
  if coalesce(l.comandada_en, l.enviada_cocina_en, l.preparando_en, l.lista_en, l.servida_en) is not null or l.monto <> 500 then
    raise exception 'T3: línea vieja no quedó en null';
  end if;

  -- T4: naive, basura, vacía y fecha imposible → null; la válida del mismo renglón sí entra
  select tl.* into l from public.pos_ndf_ticket_lines tl join public.pos_ndf_tickets t on t.id=tl.ticket_id
   where t.local='prueba-250' and t.numero_factura='990000002';
  if coalesce(l.comandada_en, l.enviada_cocina_en, l.preparando_en, l.lista_en) is not null then
    raise exception 'T4: se guardó una hora sin zona o ilegible';
  end if;
  if l.servida_en is distinct from '2026-12-10 19:30:00-06'::timestamptz then raise exception 'T4: la válida no entró'; end if;

  -- T5: re-ingesta (re-backfill) reemplaza las líneas sin duplicar y pisa las horas con lo último
  r := public.pos_ndf_ingestar('prueba-250', jsonb_build_array(tk->0), jsonb_build_array(
    jsonb_build_object('numero_factura','990000001','codigo_producto','100','nombre','X','cantidad',1,'monto',1000,
      'servida_en','2026-12-11T01:25:00Z')), null, null);
  select count(*) into n from public.pos_ndf_ticket_lines where ticket_id=v_id;
  if n <> 1 then raise exception 'T5: líneas duplicadas (%)', n; end if;
  select * into l from public.pos_ndf_ticket_lines where ticket_id=v_id;
  if l.servida_en is distinct from '2026-12-10 19:25:00-06'::timestamptz or l.comandada_en is not null then
    raise exception 'T5: re-ingesta no pisó las horas';
  end if;

  -- T6: firma, dueño, SECURITY DEFINER y permisos de pos_ndf_ingestar iguales que antes
  select count(*) into n from pg_proc p where p.proname='pos_ndf_ingestar'
     and p.oid::regprocedure::text = 'pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)' and p.prosecdef
     and p.proacl::text = '{postgres=X/postgres,service_role=X/postgres}';
  if n <> 1 then raise exception 'T6: firma o permisos cambiaron'; end if;
  if has_function_privilege('anon', 'public.pos_ndf_hora_linea(text)', 'execute')
     or has_function_privilege('authenticated', 'public.pos_ndf_ingestar(text,jsonb,jsonb,jsonb,jsonb)', 'execute') then
    raise exception 'T6: permisos abiertos';
  end if;

  -- T7: el cursor no se tocó (p_cursor null) y no quedó snapshot de mesas
  if exists (select 1 from public.pos_ndf_cursor where local='prueba-250') then raise exception 'T7: cursor escrito'; end if;

end $b$;

do $$ begin
  begin perform pg_temp.bateria(); insert into _res values ('con 250: BATERIA_OK');
  exception when others then insert into _res values ('con 250: FALLA '||sqlerrm); end;
end $$;
-- Mutación 1: la hora sin chequeo de zona (un naive se interpretaría con la zona del servidor) → tiene que caer T4.
create or replace function public.pos_ndf_hora_linea(p text) returns timestamptz language plpgsql stable as $m$
begin return p::timestamptz; exception when others then return null; end; $m$;
do $$ begin
  begin perform pg_temp.bateria(); insert into _res values ('mutación hora sin zona: SOBREVIVE');
  exception when others then insert into _res values ('mutación hora sin zona: CAE '||sqlerrm); end;
end $$;
-- Mutación 2: el insert no guarda las horas → tiene que caer T2.
create or replace function public.pos_ndf_hora_linea(p text) returns timestamptz language sql stable as $m$ select null::timestamptz $m$;
do $$ begin
  begin perform pg_temp.bateria(); insert into _res values ('mutación insert sin horas: SOBREVIVE');
  exception when others then insert into _res values ('mutación insert sin horas: CAE '||sqlerrm); end;
end $$;
select string_agg(r, ' | ') as resultado from _res;
