-- 352_pruebas · Códigos por vigencia y bloque del tasting. Todo ficticio, en UNA transacción que termina en ROLLBACK.
-- Se arma y se corre con scripts/sql/352_pruebas.py (local o staging; nunca prod). El lote (`352_lote.json`) sale del mismo
-- código que corre en el Edge (`src/shared/ndf/tasting.fixture.ts`); un test del Gate cuida que no se separen.
begin;
create temp table _r352 (n serial, caso text, ok boolean, detalle text) on commit drop;
create temp table _lote352 (j jsonb) on commit drop;
insert into _lote352 values ($lote$@@LOTE@@$lote$);
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r352 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create function pg_temp.ingestar(p_k text) returns jsonb language sql as $f$
  select public.pos_ndf_ingestar(j -> p_k ->> 'p_local', j -> p_k -> 'p_tickets', j -> p_k -> 'p_lineas', null, null) from _lote352 $f$;
create function pg_temp.nom(p_nro text, p_cod text) returns text language sql as $f$
  select string_agg(distinct l.nombre, '|') from public.pos_ndf_ticket_lines l join public.pos_ndf_tickets t on t.id = l.ticket_id
   where t.numero_factura = 'Z352-' || p_nro and t.local = 'santa-teresa' and l.codigo_producto = p_cod $f$;
-- como X (null = anon); un error vuelve como {"error": "<sqlstate>"}
create function pg_temp.como(p_uid uuid, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', case when p_uid is null then 'anon' else 'authenticated' end)::text, true);
  if p_uid is null then set local role anon; else set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true);
  return coalesce(r, 'null');
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate, 'msg', sqlerrm);
end $f$;
create function pg_temp.u(p text) returns uuid language sql immutable as $f$ select ('00000000-0000-4000-8352-0000000000' || p)::uuid $f$;
insert into public.locations (id, name) values ('santa-teresa', 'Ficticio ST'), ('nosara', 'Ficticio NO') on conflict (id) do nothing;
insert into auth.users (id, raw_user_meta_data)
select pg_temp.u(k), jsonb_build_object('full_name', 'Ficticio ' || k) from unnest(array['01', '02', '03', '04', '05']) k;
update public.profiles p set role = x.rol::public.user_role, is_active = true
  from (values ('01', 'owner'), ('02', 'contador'), ('03', 'manager'), ('04', 'manager'), ('05', 'salonero')) x(k, rol) where p.id = pg_temp.u(x.k);
delete from public.profile_locations where profile_id in (select pg_temp.u(k) from unnest(array['01', '02', '03', '04', '05']) k);
insert into public.profile_locations (profile_id, location_id) values
  (pg_temp.u('03'), 'santa-teresa'), (pg_temp.u('04'), 'nosara'), (pg_temp.u('05'), 'santa-teresa');

-- ── Antes de la 352: ventas viejas de los mismos códigos, y lo que se carga por código (198) ───────────────────────────
-- También las nuevas: el Edge puede ir antes que la migración, y las ventas de esa noche entraron antes que las dos.
do $antes$ begin
  perform pg_temp.ingestar('viejas_antes');
  perform pg_temp.r('P00 el Edge nuevo contra la base sin la 352: entran todas', (pg_temp.ingestar('nuevas') ->> 'tickets')::int = 18);
end $antes$;
insert into public.pos_producto_ajustes (local, codigo, rinde_personas, categoria)
select 'santa-teresa', c, 1, k from (values ('192', 'menu_especial'), ('680', 'comida')) x(c, k)
on conflict (local, codigo) do nothing;
insert into public.club_config (location_id) values ('santa-teresa') on conflict do nothing;
update public.club_config set club_activo = true, cortesia_familia = 17, lc_excepciones_desde = '2026-01-01', articulos_cero_permitidos = '{}' where location_id = 'santa-teresa';
create temp table _antes352 on commit drop as
  select pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_productos('santa-teresa', '2026-06-10', '2026-06-10')$q$) as prod,
         pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_mix('santa-teresa', '2026-06-10', '2026-06-10')$q$) as mix,
         (select count(*) from public.cash_movements) as caja;

-- @@352@@

do $nuevas$ begin perform pg_temp.ingestar('nuevas'); perform pg_temp.ingestar('nosara'); end $nuevas$;

do $casos$
declare j jsonb; k jsonb; v text; d constant text := $q$public.pos_ventas_tasting('santa-teresa', '2027-12-31', '2027-12-31')$q$;
begin
  -- Personas: de lo crudo del PoS a la base
  select string_agg(x.nro || '=' || coalesce(t.pax_articulo, -1) || '/' || coalesce(t.pax, -1), ' ' order by x.o) into v
    from (values (1, 'A'), (2, 'B'), (3, 'C'), (4, 'D'), (5, 'E')) x(o, nro)
    left join public.pos_ndf_tickets t on t.local = 'santa-teresa' and t.numero_factura = 'Z352-' || x.nro;
  perform pg_temp.r('P01 los cinco casos del dueño: 2, 2, 4, 2 y 3 personas', v = 'A=2/2 B=2/2 C=4/4 D=2/2 E=3/3', v);
  select string_agg(numero_factura || '=' || pax, ' ' order by numero_factura) into v from public.pos_ndf_tickets
   where local = 'nosara' and numero_factura like 'Z352-%';
  perform pg_temp.r('P02 Nosara sin cambios: el mismo código no cuenta personas', v = 'Z352-B=0 Z352-E=3', v);
  j := pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_resumen('santa-teresa', '2027-12-31', '2027-12-31')$q$);
  perform pg_temp.r('P03 «Resumen» (sin tocarlo) suma las mismas personas ese día', (j #>> '{dias,0,5}')::int = 37, j #>> '{dias,0}');
  select string_agg(right(t ->> 'numero_factura', 1) || '=' || (t ->> 'pax_articulo'), ' ' order by t ->> 'numero_factura') into v
    from jsonb_array_elements(pg_temp.como(pg_temp.u('01'), $q$(select jsonb_agg(to_jsonb(x)) from public.pos_ventas_tickets_rango('santa-teresa', '2027-12-31 12:00-06', '2028-01-01 04:00-06') x)$q$)) t
   where t ->> 'numero_factura' in ('Z352-A', 'Z352-B', 'Z352-C', 'Z352-D', 'Z352-E');
  perform pg_temp.r('P04 y la lectura por factura que usan «Equipo» y «Mi Rendimiento», también', v = 'A=2 B=2 C=4 D=2 E=3', v);

  -- El bloque
  j := pg_temp.como(pg_temp.u('01'), d);
  perform pg_temp.r('B01 mesas, tasting, menús y personas de la jornada',
    (j ->> 'mesas')::int = 12 and (j ->> 'tasting')::int = 25 and (j ->> 'menus')::numeric = 12.5 and (j ->> 'personas')::int = 31, j::text);
  perform pg_temp.r('B02 venta neta: la mesa entera y solo el tasting',
    (j ->> 'neta_cts')::bigint = 3500000 and (j ->> 'neta_tasting_cts')::bigint = 2500000, j ->> 'neta_cts');
  select string_agg((i ->> 0) || '=' || (i ->> 2), ' ' order by i ->> 0) into v from jsonb_array_elements(j -> 'incluidos') i;
  perform pg_temp.r('B03 sake, cava y panna cotta, también de una factura solo con lo incluido', v = '680=1 691=4 694=2', v);
  select string_agg((i ->> 'factura') || ':' || (i ->> 'motivos'), ' ' order by (i ->> 'factura') collate "C") into v from jsonb_array_elements(j -> 'revisar') i;
  perform pg_temp.r('B04 a revisar: sin PAX con carta, impar, más tasting que PAX y cuenta dividida (no la de dos horas después ni la de otra área)',
    v = 'Z352-D:["sin_pax_con_carta"] Z352-DIV-T:["cuenta_dividida"] Z352-IMPAR:["impar"] Z352-MAS:["mas_tasting_que_pax"]', v);
  k := pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_tasting('santa-teresa', '2028-01-01', '2028-01-01')$q$);
  perform pg_temp.r('B05 la factura de las 00:10 (en barra) es de la jornada del 31, no del 1', (k ->> 'mesas')::int = 0 and not (k ->> 'hay')::boolean, k::text);
  update public.pos_ndf_tickets set fecha_cierra = null where local = 'santa-teresa' and numero_factura = 'Z352-MADRUGADA';
  k := pg_temp.como(pg_temp.u('01'), d);
  perform pg_temp.r('B06 con el lote todavía abierto, también', (k ->> 'mesas')::int = 12, k ->> 'mesas');
  update public.pos_ndf_tickets set pax = 0, pax_articulo = 0 where local = 'santa-teresa' and numero_factura = 'Z352-B';
  k := pg_temp.como(pg_temp.u('01'), d);
  perform pg_temp.r('B07 una factura que entró con el Edge anterior (0 personas) da bien en el bloque', (k ->> 'personas')::int = 31, k ->> 'personas');
  perform pg_temp.r('B08 antes de la fecha no hay bloque',
    pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_tasting('santa-teresa', '2026-06-10', '2026-12-30')$q$) = '{"hay": false}'
    and pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_tasting('nosara', '2027-12-31', '2027-12-31')$q$) = '{"hay": false}');

  -- Permisos
  perform pg_temp.r('S01 contador y manager del local lo ven', pg_temp.como(pg_temp.u('02'), d) ? 'mesas' and pg_temp.como(pg_temp.u('03'), d) ? 'mesas');
  perform pg_temp.r('S02 manager de otro local, salonero y anon: 42501',
    pg_temp.como(pg_temp.u('04'), d) ->> 'error' = '42501' and pg_temp.como(pg_temp.u('05'), d) ->> 'error' = '42501' and pg_temp.como(null, d) ->> 'error' = '42501');
  perform pg_temp.r('S03 la tabla no se lee por la API', pg_temp.como(pg_temp.u('01'), '(select count(*) from public.pos_producto_vigencias)') ->> 'error' = '42501');

  -- Mix: la mesa con tasting sigue afuera, y lo que va solo a ₡0 del menú no es regalía
  j := pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_mix('santa-teresa', '2027-12-31', '2027-12-31')$q$) #> '{turnos,0}';
  -- salón, noche: A B C D IMPAR MAS P678 LINEAS NEGATIVA (tiene la línea) + SOLOCERO y las tres DIV con tasting afuera; adentro, E y DIV-PAX
  perform pg_temp.r('M01 mesas con tasting afuera del mix; lo incluido solo, tampoco es regalía',
    (j ->> 'fuera_menu')::int = 13 and (j ->> 'fuera_regalia')::int = 0 and (j ->> 'mesas')::int = 2 and (j ->> 'personas')::int = 7, j::text);

  -- Categoría y nombre por vigencia
  j := pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_productos('santa-teresa', '2026-06-01', '2027-12-31')$q$);
  select string_agg(concat_ws('/', p ->> 1, p ->> 7, p ->> 9), ' ' order by p ->> 9) into v from jsonb_array_elements(j -> 'productos') p where p ->> 0 = '680';
  perform pg_temp.r('C01 el 680 en un período que cruza: una fila por vigencia, comida antes y bebida ahora',
    v = 'FICTICIO VIEJO 680/comida/2000-01-01 CAVA TASTING x2/bebida/2026-12-31', v);
  select string_agg(p ->> 7, ' ') into v from jsonb_array_elements(j -> 'productos') p where p ->> 0 = '691' and p ->> 1 = 'SAKE TASTING x2';
  perform pg_temp.r('C02 el 691 también es bebida', v = 'bebida', v);
  perform pg_temp.r('C03 por mes, lo de junio queda en comida y lo de diciembre de 2027 en bebida',
    exists (select 1 from jsonb_array_elements(j -> 'meses') m where m ->> 0 = '2026-06' and m ->> 1 = '11' and m ->> 5 = 'comida')
    and exists (select 1 from jsonb_array_elements(j -> 'meses') m where m ->> 0 = '2027-12' and m ->> 1 = '11' and m ->> 5 = 'bebida'));
  perform pg_temp.r('C04 un código que no se reutilizó no trae el dato de más',
    not exists (select 1 from jsonb_array_elements(j -> 'productos') p where p ->> 0 = 'Z352C' and jsonb_array_length(p) <> 9));
  k := pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_productos('santa-teresa', '2026-06-10', '2026-06-10')$q$);
  select jsonb_agg(case when jsonb_array_length(p) = 10 then p - 9 else p end order by o) into j from jsonb_array_elements(k -> 'productos') with ordinality x(p, o);
  perform pg_temp.r('C05 un período viejo: filas, meses y neta idénticos a antes de la 352 (salvo el dato de más al final)',
    j = (select prod -> 'productos' from _antes352) and k -> 'meses' = (select prod -> 'meses' from _antes352) and k -> 'neta_cts' = (select prod -> 'neta_cts' from _antes352)
    and pg_temp.como(pg_temp.u('01'), $q$public.pos_ventas_mix('santa-teresa', '2026-06-10', '2026-06-10')$q$) = (select mix from _antes352));
  perform pg_temp.r('C06 en ese período el catálogo dice la categoría de entonces',
    (select c ->> 6 from jsonb_array_elements(k -> 'catalogo') c where c ->> 0 = '680') = 'comida');

  -- Reenvíos
  v := (select nombre from public.pos_producto_vigencias where local = 'santa-teresa' and codigo = '192' and hasta is not null);
  perform pg_temp.r('N01 el nombre de antes salió de las ventas', v is not null and v <> 'TASTING', v);
  perform pg_temp.ingestar('viejas_reenvio');
  perform pg_temp.r('N02 una factura vieja reenviada con el nombre de hoy recupera el suyo (también la de las 00:30 del 31)',
    pg_temp.nom('VIEJA', '192') = v and pg_temp.nom('BORDE', '192') = v and pg_temp.nom('VIEJA', '680') = 'FICTICIO VIEJO 680', pg_temp.nom('VIEJA', '192'));
  perform pg_temp.r('N03 y sigue sin personas', (select sum(pax) from public.pos_ndf_tickets where local = 'santa-teresa' and numero_factura in ('Z352-VIEJA', 'Z352-BORDE')) = 0);
  perform pg_temp.ingestar('viejas_otro');
  perform pg_temp.r('N04 un nombre viejo distinto no se pisa', pg_temp.nom('VIEJA', '192') = 'FICTICIO MAS VIEJO', pg_temp.nom('VIEJA', '192'));
  perform pg_temp.ingestar('nuevas');
  j := pg_temp.como(pg_temp.u('01'), d);
  perform pg_temp.r('N05 reenviar las de hoy no duplica nada ni cambia el nombre',
    (j ->> 'tasting')::int = 25 and (j ->> 'personas')::int = 31 and pg_temp.nom('A', '192') = 'TASTING', j::text);
  perform pg_temp.r('N06 el catálogo queda con el nombre de hoy', (select nombre from public.pos_productos where local = 'santa-teresa' and codigo = '192') = 'TASTING');

  -- Club: ₡0 parte del menú
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('01'), 'role', 'authenticated')::text, true);
  select string_agg(x.factura, ' ' order by x.factura) into v from (
    select * from public.club_excepciones__nucleo('2026-06-01', '2026-12-31', 'santa-teresa', 'CORTESIA_NO_CONFIGURADA')
    union all select * from public.club_excepciones__nucleo('2027-12-31', '2028-01-02', 'santa-teresa', 'CORTESIA_NO_CONFIGURADA')) x where x.factura like 'Z352-%';
  perform set_config('request.jwt.claims', '', true);
  perform pg_temp.r('E01 a ₡0: la vieja sigue saliendo en las excepciones del Club; las del tasting, no', v = 'Z352-VIEJA', v);

  -- Cambiar la categoría a mano
  j := pg_temp.como(pg_temp.u('01'), $q$public.pos_catalogo_productos('santa-teresa')$q$);
  select concat_ws('/', p ->> 3, p ->> 4) into v from jsonb_array_elements(j -> 'productos') p where p ->> 0 = '680';
  perform pg_temp.r('G01 «Catálogo»: el 680 es el de la vigencia de hoy',
    v = case when public._pos_jornada(now()) >= '2026-12-31' then 'bebida/bebida' else 'comida/comida' end, v);
  if public._pos_jornada(now()) >= '2026-12-31' then
    j := pg_temp.como(pg_temp.u('01'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '680', 1, 'otros', null)$q$);
    perform pg_temp.r('G02 cambiar la categoría de hoy no toca la de antes', not (j ? 'error')
      and (select categoria from public.pos_producto_vigencias where codigo = '680' and hasta is null) = 'otros'
      and (select categoria from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = '680') = 'comida', j::text);
    j := pg_temp.como(pg_temp.u('01'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '680', 1, null, null)$q$);
    perform pg_temp.r('G03 «De su familia» deja la de la familia', not (j ? 'error')
      and (select categoria from public.pos_producto_vigencias where codigo = '680' and hasta is null)
          = (select categoria from public.pos_familias where local = 'santa-teresa' and familia = 11), j::text);
  end if;
  j := pg_temp.como(pg_temp.u('01'), $q$public.pos_producto_ajuste_guardar('santa-teresa', 'Z352C', 2, 'bebida', null)$q$);
  perform pg_temp.r('G04 un código que no se reutilizó se guarda como siempre', not (j ? 'error')
    and (select rinde_personas || categoria from public.pos_producto_ajustes where local = 'santa-teresa' and codigo = 'Z352C') = '2bebida', j::text);
  perform pg_temp.r('G05 nadie más escribe', pg_temp.como(pg_temp.u('02'), $q$public.pos_producto_ajuste_guardar('santa-teresa', '680', 1, 'comida', null)$q$) ->> 'error' = '42501');
  perform pg_temp.r('Z01 caja sin tocar', (select caja from _antes352) = (select count(*) from public.cash_movements));
end $casos$;

-- @@352R@@

select pg_temp.r('R01 vuelta atrás: sin tabla ni función (las seis huellas las compara el propio guion)',
  to_regclass('public.pos_producto_vigencias') is null and to_regprocedure('public.pos_ventas_tasting(text,date,date)') is null
  and to_regprocedure('public._pos_jornada(timestamptz)') is not null);
select n, case when ok then 'ok' else 'FALLA' end, caso, case when not ok then left(detalle, 600) end from _r352 order by n;
rollback;
