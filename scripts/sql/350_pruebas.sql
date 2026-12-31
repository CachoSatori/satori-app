-- 350_pruebas · Liquidaciones de datáfono. UNA transacción descartada, sobre una base sin la 350: la aplica, corre los casos,
-- aplica la vuelta atrás y termina en ROLLBACK. Se arma con scripts/sql/350_pruebas.py. Nunca prod. Todo ficticio.
begin;
create temp table _antes350 on commit drop as
  select p.oid::regprocedure::text as f, md5(p.prosrc) as h, p.proacl::text as acl from pg_proc p where p.pronamespace = 'public'::regnamespace;
-- @@350@@
create temp table _r350 (n serial, caso text, ok boolean, detalle text) on commit drop;
create function pg_temp.r(p_caso text, p_ok boolean, p_det text default null) returns void language sql as $f$
  insert into _r350 (caso, ok, detalle) values (p_caso, coalesce(p_ok, false), p_det) $f$;
create temp table _k350 (k text primary key, id uuid not null default gen_random_uuid()) on commit drop;
create function pg_temp.k(p_k text) returns uuid language sql as $f$ select id from _k350 where k = p_k $f$;
insert into _k350 (k) select unnest(array['OW', 'CO', 'MA', 'MB', 'MS', 'CA', 'SA', 'IN']);
insert into public.locations (id, name) values ('p350a', 'Local Ficticio A'), ('p350b', 'Local Ficticio B');
insert into auth.users (id, raw_user_meta_data) select id, json_build_object('full_name', 'Ficticio 350 ' || k)::jsonb from _k350;
update public.profiles p set role = x.rol::public.user_role, is_active = x.activa
  from (values ('OW', 'owner', true), ('CO', 'contador', true), ('MA', 'manager', true), ('MB', 'manager', true), ('MS', 'manager', true),
               ('CA', 'cajero', true), ('SA', 'salonero', true), ('IN', 'owner', false)) x(k, rol, activa) where p.id = pg_temp.k(x.k);
delete from public.profile_locations where profile_id in (select id from _k350);
insert into public.profile_locations (profile_id, location_id, principal)
  select pg_temp.k(x.k), x.l, true from (values ('MA', 'p350a'), ('MB', 'p350b'), ('CA', 'p350a'), ('SA', 'p350a')) x(k, l);

-- como X (null = anon, 'service' = la Edge): devuelve el valor en json; un error vuelve como {"error": "<sqlstate>:<mensaje>"}
create function pg_temp.como(p_quien text, p_sql text) returns jsonb language plpgsql as $f$
declare r jsonb; begin
  if p_quien = 'service' then set local role service_role;
  elsif p_quien is null then perform set_config('request.jwt.claims', '{"role":"anon"}', true); set local role anon;
  else perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.k(p_quien), 'role', 'authenticated')::text, true); set local role authenticated; end if;
  execute 'select to_jsonb((' || p_sql || '))' into r;
  reset role; perform set_config('request.jwt.claims', '', true); return r;
exception when others then
  reset role; perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('error', sqlstate || ':' || sqlerrm);
end $f$;
-- «-» = no hubo error (nunca null: bool_and se saltea los null y el caso pasaría solo)
create function pg_temp.err(p jsonb) returns text language sql as $f$ select coalesce(left(p ->> 'error', 5), '-') $f$;
-- una lectura «ok»: datáfono, ddmm+batch, sello del PDF y cambios encima
create function pg_temp.pdf(p_term text, p_sello text, p_cab jsonb default '{}', p_mas jsonb default '{}', p_batch text default '272712301', p_ddmm text default '2809') returns jsonb language sql as $f$
  select jsonb_build_object('fuente', 'prueba', 'envio', 'envio-0001', 'estado', 'ok', 'motivos', '[]'::jsonb, 'parser_version', 1,
    'pdf_sha256', encode(sha256(p_sello::bytea), 'hex'), 'pdf_path', encode(sha256(p_sello::bytea), 'hex') || '.pdf',
    'cabecera', jsonb_build_object('lote', p_batch || p_term || '188' || p_ddmm, 'terminal', p_term, 'batch', p_batch, 'moneda', 'CRC',
      'corte_en', '2027-09-28T23:01:00-06:00', 'fecha_cierre', '2027-09-29', 'fecha_deposito', '2027-09-29', 'cuenta_ult4', '0304', 'remisiones', 1,
      'monto', '110000.00', 'vouchers', 5, 'comision', '1980.00', 'ret_iva', '5840.98', 'ret_isr', '1935.99', 'neto', '100243.03', 'ret_isr_informada', true) || p_cab,
    'lineas', jsonb_build_array(
      jsonb_build_object('n', 1, 'detalle', 'No definida', 'monto', '100000.00', 'vouchers', 4, 'comision', '1800.00', 'ret_iva', '5309.98', 'ret_isr', '1759.99', 'neto', '91130.03'),
      jsonb_build_object('n', 2, 'detalle', 'No definida', 'monto', '10000.00', 'vouchers', 1, 'comision', '180.00', 'ret_iva', '531.00', 'ret_isr', '176.00', 'neto', '9113.00'))) || p_mas $f$;
create function pg_temp.sin_leer(p_term text, p_sello text, p_ver int default 1, p_lote text default null) returns jsonb language sql as $f$
  select pg_temp.pdf(p_term, p_sello, '{}', jsonb_build_object('estado', 'revisar', 'motivos', '["las filas no suman el subtotal y los totales"]'::jsonb, 'parser_version', p_ver, 'lineas', '[]'::jsonb,
    'cabecera', case when p_lote is null then jsonb_build_object('terminal', p_term, 'fecha_deposito', '2027-09-29')
      else jsonb_build_object('terminal', p_term, 'lote', p_lote, 'batch', left(p_lote, 9), 'moneda', 'CRC', 'corte_en', '2027-09-28T23:01:00-06:00', 'fecha_deposito', '2027-09-29') end)) $f$;
create function pg_temp.ing(p jsonb) returns jsonb language sql as $f$ select pg_temp.como('service', format('public.datafono_ingestar(%L::jsonb)', p)) $f$;
create function pg_temp.alta(p_quien text, p_term text, p_local text, p_alias text default 'Barra', p_activo boolean default true) returns jsonb language sql as $f$
  select pg_temp.como(p_quien, format('public.datafono_terminal_guardar(%L, %L, %L, %L)', p_term, p_local, p_alias, p_activo)) $f$;
create function pg_temp.fila(p_term text) returns public.datafono_liquidaciones language sql as $f$
  select l from public.datafono_liquidaciones l where l.terminal = p_term order by l.recibido_en desc, l.id limit 1 $f$;
create function pg_temp.mes(p_local text) returns numeric language sql as $f$
  select coalesce(sum(monto), 0) from public.datafono_liquidaciones where location_id = p_local and estado = 'ok' and fecha_deposito between '2027-09-01' and '2027-09-30' $f$;
create function pg_temp.cuantas(p_term text) returns bigint language sql as $f$ select count(*) from public.datafono_liquidaciones where terminal = p_term $f$;

-- La acción va en su propia sentencia (haz) y el caso mira después: dentro de una misma sentencia no se vería lo que la acción escribió.
create temp table _v350 (v jsonb) on commit drop;
create function pg_temp.haz(p jsonb) returns void language sql as $f$ delete from _v350; insert into _v350 values (p) $f$;
create function pg_temp.res() returns text language sql as $f$ select v ->> 'resultado' from _v350 $f$;

-- ── A · alta y permisos del alta ──
select pg_temp.r('A01 el owner carga un datáfono', pg_temp.alta('OW', '80000001', 'p350a') = '{"terminal": "80000001", "pasaron": 0}');
select pg_temp.r('A02 nadie más: contador, manager, cajero, owner inactivo, anon', bool_and(pg_temp.err(pg_temp.alta(q, '80000009', 'p350a')) = '42501')) from unnest(array['CO', 'MA', 'CA', 'IN', null]) q;
select pg_temp.r('A03 número, nombre y local se validan', pg_temp.err(pg_temp.alta('OW', '8000001', 'p350a')) = '22023' and pg_temp.err(pg_temp.alta('OW', '80000009', 'p350a', '  ')) = '22023'
  and pg_temp.err(pg_temp.alta('OW', '80000009', 'no-existe')) = '22023' and pg_temp.err(pg_temp.alta('OW', '80000009', null)) = '22023');
select pg_temp.haz(pg_temp.alta('OW', '80000001', 'p350b'));
select pg_temp.r('A04 pasarlo a otro local no se puede desde acá', pg_temp.err(v) = 'P0001' and (select location_id = 'p350a' from public.datafono_terminales where terminal = '80000001'), v::text) from _v350;
select pg_temp.r('A05 queda quién lo cargó', (select creado_por = pg_temp.k('OW') and actualizado_por = pg_temp.k('OW') from public.datafono_terminales where terminal = '80000001'));

-- ── I · idempotencia ──
do $d$ declare v jsonb; n int := 0; begin
  for i in 1..10 loop v := pg_temp.ing(pg_temp.pdf('80000001', 'uno')); if v ->> 'resultado' = (case i when 1 then 'nuevo' else 'duplicado' end) then n := n + 1; end if; end loop;
  perform pg_temp.r('I01 el mismo PDF diez veces: una fila, dos líneas y el mes no cambia', n = 10 and pg_temp.cuantas('80000001') = 1 and pg_temp.mes('p350a') = 110000.00
    and (select count(*) = 2 from public.datafono_liquidacion_lineas) and (select count(*) = 10 from public.datafono_ingesta_bitacora), n::text);
end $d$;
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000001', 'uno-bis', '{"fecha_cierre": "2027-09-30"}')));
select pg_temp.r('I02 otro PDF con el mismo lote: queda el primero y se avisa', v ->> 'resultado' = 'version' and pg_temp.cuantas('80000001') = 1 and pg_temp.mes('p350a') = 110000.00
  and (select count(*) = 1 from public.datafono_versiones where resuelta_en is null), v::text) from _v350;
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000001', 'uno-bis')));
select pg_temp.r('I03 esa versión, otra vez: duplicado', pg_temp.res() = 'duplicado' and (select count(*) = 1 from public.datafono_versiones));
select pg_temp.r('I04 alterado (sin leer) con el lote ya guardado: tampoco lo pisa', pg_temp.ing(pg_temp.sin_leer('80000001', 'uno-alt', 1, '272712301800000011882809')) ->> 'resultado' = 'version' and pg_temp.mes('p350a') = 110000.00);

-- ── V · mismo lote: una leída bien reemplaza a una sin leer; nunca al revés ni entre dos leídas bien ──
select pg_temp.alta('OW', '80000006', 'p350b', 'Terraza');
select pg_temp.ing(pg_temp.sin_leer('80000006', 'v-mala', 1, '272712301800000061882809')), pg_temp.ing(pg_temp.sin_leer('80000006', 'v-mala2', 1, '272712301800000061882809'));
select pg_temp.como('CO', format('public.datafono_dar_por_vista(%L, %L)', (pg_temp.fila('80000006')).id, 'ya la miré'));
create temp table _v01 on commit drop as select (pg_temp.fila('80000006')).id;
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000006', 'v-buena')));
select pg_temp.r('V01 la alterada llegó primero: la buena la reemplaza en la misma fila, suma, y la marca de vista se va', pg_temp.res() = 'reemplaza' and pg_temp.cuantas('80000006') = 1 and pg_temp.mes('p350b') = 110000.00
  and (select estado = 'ok' and monto = 110000.00 and vista_en is null and pdf_sha256 = encode(sha256('v-buena'), 'hex') and pdf_path = pdf_sha256 || '.pdf' and id = (select id from _v01) from public.datafono_liquidaciones where terminal = '80000006')
  and (select count(*) = 2 from public.datafono_liquidacion_lineas l join public.datafono_liquidaciones q on q.id = l.liquidacion_id where q.terminal = '80000006'), (select v::text from _v350));
select pg_temp.r('V02 queda el rastro: el PDF reemplazado, resuelto y con su motivo; la bitácora lo dice', (select resuelta_en is not null and resolucion like 'estaba sin leer (las filas%' from public.datafono_versiones where pdf_sha256 = encode(sha256('v-mala'), 'hex'))
  and exists (select 1 from public.datafono_ingesta_bitacora where resultado = 'reemplaza'));
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000006', 'v-otra', '{"monto": "110000.10", "neto": "100243.13"}', jsonb_build_object('lineas', jsonb_set(jsonb_set(pg_temp.pdf('80000006', 'x') -> 'lineas', '{0,monto}', '"100000.10"'), '{0,neto}', '"91130.13"')))));
select pg_temp.r('V03 otra leída bien y distinta NO la pisa: queda la primera y se avisa', pg_temp.res() = 'version' and pg_temp.mes('p350b') = 110000.00 and (select resuelta_en is null from public.datafono_versiones where pdf_sha256 = encode(sha256('v-otra'), 'hex')), (select v::text from _v350));
select pg_temp.haz(pg_temp.ing(pg_temp.sin_leer('80000006', 'v-mala', 1, '272712301800000061882809')));
select pg_temp.r('V04 la mala, otra vez: duplicado; no vuelve', pg_temp.res() = 'duplicado' and pg_temp.mes('p350b') = 110000.00 and pg_temp.cuantas('80000006') = 1);
select pg_temp.ing(pg_temp.sin_leer('80000007', 'w1', 1, '272712301800000071882809')), pg_temp.ing(pg_temp.sin_leer('80000007', 'w2', 1, '272712301800000071882809'));
select pg_temp.r('V05 las dos sin leer: un lector nuevo prueba también la versión', public.datafono_por_releer(2, 20) ? (encode(sha256('w2'), 'hex') || '.pdf'));
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000007', 'w2', '{}', '{"parser_version": 2}')));
select pg_temp.r('V06 si la versión se lee bien, reemplaza y deja de ser versión pendiente', pg_temp.res() = 'reemplaza' and (select estado = 'terminal_desconocido' and monto = 110000.00 from public.datafono_liquidaciones where terminal = '80000007')
  and (select array_agg(pdf_sha256) = array[encode(sha256('w1'), 'hex')] from public.datafono_versiones where lote = '272712301800000071882809'));
delete from public.datafono_liquidaciones where terminal in ('80000006', '80000007');
delete from public.datafono_versiones where lote like '27271230180000006%' or lote like '27271230180000007%';

-- ── R · «revisar» no suma ──
select pg_temp.alta('OW', '80000002', 'p350a', 'Salón');
select pg_temp.haz(pg_temp.ing(pg_temp.sin_leer('80000002', 'dos')));
select pg_temp.r('R01 sin leer: queda con su motivo, su local y sin un solo monto', v ->> 'resultado' = 'revisar' and (f).estado = 'revisar' and (f).location_id = 'p350a' and (f).motivo like 'las filas%'
  and num_nonnulls((f).ret_isr_informada, (f).monto, (f).neto, (f).comision, (f).ret_iva, (f).ret_isr, (f).vouchers) = 0 and pg_temp.mes('p350a') = 110000.00, v::text)
  from _v350, pg_temp.fila('80000002') f;
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000002', 'dos-m', '{"lote": null, "batch": null}', '{"estado": "revisar", "motivos": ["x"]}')));
select pg_temp.r('R02 aunque el pedido traiga montos, «revisar» no los guarda', pg_temp.res() = 'revisar' and pg_temp.cuantas('80000002') = 2
  and (select bool_and(monto is null) from public.datafono_liquidaciones where estado = 'revisar') and not exists (select 1 from public.datafono_liquidacion_lineas l join public.datafono_liquidaciones q on q.id = l.liquidacion_id where q.estado = 'revisar'));
select pg_temp.r('R03 un pedido vacío no entra', pg_temp.err(pg_temp.como('service', $$(select 1 from public.datafono_ingestar(null))$$)) = '22023');
do $d$ begin
  begin update public.datafono_liquidaciones set monto = 1, vouchers = 1, comision = 0, ret_iva = 0, ret_isr = 0, neto = 1, remisiones = 1, ret_isr_informada = true where estado = 'revisar'; perform pg_temp.r('R04 la base no deja poner montos a un «revisar», ni con un update directo', false);
  exception when check_violation then perform pg_temp.r('R04 la base no deja poner montos a un «revisar», ni con un update directo', true); end;
end $d$;

-- ── C · la cuenta cierra al céntimo, también en la base ──
select pg_temp.r('C01 neto de la cabecera corrido un céntimo: 23514 y nada guardado', pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'c1', '{"neto": "100243.04"}'))) = '23514' and pg_temp.cuantas('80000003') = 0);
select pg_temp.r('C02 cabecera coherente que no es la suma de las líneas: 23514', v ->> 'error' like '23514:%no suman%' and pg_temp.cuantas('80000003') = 0, v::text) from (select pg_temp.ing(pg_temp.pdf('80000003', 'c2', '{"monto": "110000.01", "neto": "100243.04"}')) v) q;
select pg_temp.r('C03 una línea que no cierra: 23514', pg_temp.err(pg_temp.ing(jsonb_set(jsonb_set(pg_temp.pdf('80000003', 'c3'), '{lineas,0,neto}', '"91130.04"'), '{lineas,1,neto}', '"9112.99"'))) = '23514');
select pg_temp.r('C04 «ok» sin líneas, con motivos o incompleto: no entra', pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'c4', '{}', '{"lineas": []}'))) = '23514'
  and pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'c4', '{}', '{"motivos": ["x"]}'))) = '22023' and pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'c4', '{"fecha_deposito": null}'))) = '23514');
select pg_temp.r('C05 lote que no es el de ese datáfono: no entra', pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'c5', '{"lote": "272712301800000041882809"}'))) = '23514');
select pg_temp.r('C06 vouchers en cero con monto: no entra', pg_temp.err(pg_temp.ing(jsonb_set(jsonb_set(pg_temp.pdf('80000003', 'c6'), '{lineas,1,vouchers}', '0'), '{cabecera,vouchers}', '4'))) = '23514');

select pg_temp.r('C07 cierre y depósito, de 0 a 10 días después del corte: fuera de eso no entra', (select bool_and(pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'c7', x))) = '23514')
  from unnest(array['{"fecha_deposito": "2028-09-29"}', '{"fecha_deposito": "2027-09-27"}', '{"fecha_cierre": "2027-10-09"}', '{"fecha_cierre": "2027-09-27"}']::jsonb[]) x) and pg_temp.cuantas('80000003') = 0);

-- ── N · retención ISR vacía ──
create function pg_temp.sin_isr(p_sello text, p_inf jsonb) returns jsonb language sql as $f$
  select jsonb_set(jsonb_set(jsonb_set(jsonb_set(pg_temp.pdf('80000003', p_sello, jsonb_build_object('ret_isr', '0.00', 'neto', '102179.02', 'ret_isr_informada', p_inf)),
    '{lineas,0,ret_isr}', '"0.00"'), '{lineas,0,neto}', '"92890.02"'), '{lineas,1,ret_isr}', '"0.00"'), '{lineas,1,neto}', '"9289.00"') $f$;
select pg_temp.r('N01 «no informada» no puede traer un monto, y hay que decir si vino', pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'n1', '{"ret_isr_informada": false}'))) = '23514'
  and pg_temp.err(pg_temp.ing(pg_temp.pdf('80000003', 'n1', '{"ret_isr_informada": null}'))) = '23514' and pg_temp.cuantas('80000003') = 0);
select pg_temp.haz(pg_temp.ing(pg_temp.sin_isr('n2', 'false')));
select pg_temp.r('N02 vacía en todo: entra con 0 y queda dicho que no vino', pg_temp.res() = 'sin_local' and (f).ret_isr = 0 and not (f).ret_isr_informada and (f).neto = 102179.02) from pg_temp.fila('80000003') f;
delete from public.datafono_liquidaciones where terminal = '80000003';

-- ── T · datáfono sin cargar ──
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000004', 't1')));
select pg_temp.r('T01 datáfono sin cargar: con montos, sin local, no suma', pg_temp.res() = 'sin_local' and (f).estado = 'terminal_desconocido' and (f).location_id is null and (f).monto = 110000.00 and pg_temp.mes('p350b') = 0)
  from pg_temp.fila('80000004') f;
select pg_temp.ing(pg_temp.sin_leer('80000004', 't1-r'));
select pg_temp.haz(pg_temp.alta('OW', '80000004', 'p350b'));
select pg_temp.r('T02 al cargarlo pasa a «ok» con ese local; lo sin leer toma el local y sigue sin leer', (select v ->> 'pasaron' = '1' from _v350) and pg_temp.mes('p350b') = 110000.00
  and (select count(*) = 1 from public.datafono_liquidaciones where terminal = '80000004' and estado = 'revisar' and location_id = 'p350b')
  and (select count(*) = 1 from public.datafono_liquidaciones where terminal = '80000004' and estado = 'ok' and motivo is null));
select pg_temp.r('T03 de baja: lo que llega después queda sin local; lo ya guardado no cambia', pg_temp.alta('OW', '80000004', 'p350b', 'Barra', false) ->> 'pasaron' = '0'
  and pg_temp.ing(pg_temp.pdf('80000004', 't3', '{}', '{}', '272721601', '2909')) ->> 'resultado' = 'sin_local' and pg_temp.mes('p350b') = 110000.00);
select pg_temp.r('T04 al reactivarlo, entra', pg_temp.alta('OW', '80000004', 'p350b') ->> 'pasaron' = '1' and pg_temp.mes('p350b') = 220000.00);

-- ── L · releer con un lector más nuevo ──
select pg_temp.r('L01 el mismo lector no vuelve a leer', pg_temp.ing(pg_temp.pdf('80000002', 'dos')) ->> 'resultado' = 'duplicado' and public.datafono_por_releer(1, 10) = '[]');
select pg_temp.r('L02 uno más nuevo lista solo lo sin leer', (select bool_and(l.estado = 'revisar') and count(*) = (select count(*) from public.datafono_liquidaciones where estado = 'revisar') from jsonb_array_elements_text(public.datafono_por_releer(2, 20)) p join public.datafono_liquidaciones l on l.pdf_path = p));
create temp table _l03 on commit drop as select id from public.datafono_liquidaciones where pdf_sha256 = encode(sha256('dos'), 'hex');
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000002', 'dos', '{}', '{"parser_version": 2}')));
select pg_temp.r('L03 releída: la MISMA fila pasa a «ok», con montos y líneas', v ->> 'resultado' = 'releida' and v ->> 'id' = l.id::text and (select estado = 'ok' and monto = 110000.00 and parser_version = 2 from public.datafono_liquidaciones where id = l.id)
  and pg_temp.mes('p350a') = 220000.00, v::text)
  from _v350, _l03 l;
select pg_temp.r('L04 lo leído bien no se vuelve a tocar, ni con uno más nuevo', pg_temp.ing(pg_temp.sin_leer('80000002', 'dos', 3)) ->> 'resultado' = 'duplicado' and pg_temp.mes('p350a') = 220000.00);
select pg_temp.ing(pg_temp.sin_leer('80000001', 'tarde'));
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000001', 'tarde', '{}', '{"parser_version": 2}')));
select pg_temp.r('L05 releída y resulta ser un lote que ya estaba: pasa a versiones, el mes no cambia', pg_temp.res() = 'version'
  and pg_temp.cuantas('80000001') = 1 and pg_temp.mes('p350a') = 220000.00 and exists (select 1 from public.datafono_versiones where pdf_sha256 = encode(sha256('tarde'), 'hex')));

-- lector 0 = el PDF no se llegó a abrir (puede ser una falla pasajera)
select pg_temp.ing(pg_temp.sin_leer('80000008', 'l6', 0));
select pg_temp.r('L06 lo que no se llegó a abrir se relee con el MISMO lector', public.datafono_por_releer(1, 20) ? (encode(sha256('l6'), 'hex') || '.pdf') and pg_temp.ing(pg_temp.sin_leer('80000008', 'l6', 0)) ->> 'resultado' = 'duplicado');
select pg_temp.haz(pg_temp.ing(pg_temp.pdf('80000008', 'l6')));
select pg_temp.r('L07 y al reenviarlo entra, una sola vez', pg_temp.res() = 'releida' and pg_temp.cuantas('80000008') = 1 and (select monto = 110000.00 and parser_version = 1 from public.datafono_liquidaciones where terminal = '80000008'));
delete from public.datafono_liquidaciones where terminal = '80000008';

-- ── M · resumen del mes ──
create function pg_temp.resumen(p_sello text) returns jsonb language sql as $f$
  select pg_temp.como('service', format('public.datafono_resumen_anotar(%L, %L, %L, %L, %L)', 'prueba', 'envio-0001', encode(sha256(p_sello::bytea), 'hex'), '2027-08-01', '2027-08-31')) $f$;
create temp table _m350 on commit drop as select count(*) n, sum(monto) plata, count(*) filter (where estado = 'revisar') sin from public.datafono_liquidaciones;
select pg_temp.ing(pg_temp.sin_leer('80000008', 'm1', 0));     -- la primera vez no se pudo abrir
select pg_temp.haz(pg_temp.resumen('m1'));
select pg_temp.r('M01 el resumen queda en la bitácora con su período, sin fila, sin plata y fuera de «sin leer»', v = '"resumen"' and (select count(*) = m.n and sum(monto) = m.plata and count(*) filter (where estado = 'revisar') = m.sin from public.datafono_liquidaciones, _m350 m group by m.n, m.plata, m.sin)
  and (select motivo = 'resumen del banco del 2027-08-01 al 2027-08-31' from public.datafono_ingesta_bitacora where resultado = 'resumen'), v::text) from _v350;
select pg_temp.haz(pg_temp.resumen('m1'));
select pg_temp.r('M02 el mismo, otra vez: duplicado', v = '"duplicado"' and (select count(*) = 1 from public.datafono_ingesta_bitacora where resultado = 'resumen'), v::text) from _v350;
select pg_temp.haz(pg_temp.resumen('uno'));
select pg_temp.r('M03 nunca borra una leída bien', pg_temp.cuantas('80000001') = 1 and pg_temp.mes('p350a') = 220000.00);
select pg_temp.r('M04 no es un error ni toca un mes en el control', c::text not like '%2027-08%' and c -> 'errores' = '[]', c ->> 'meses') from (select pg_temp.como('CO', 'public.datafono_control()') c) q;

-- ── J · jornada ──
select pg_temp.ing(pg_temp.pdf('80000001', 'j1', '{"corte_en": "2027-10-01T00:01:00-06:00", "fecha_cierre": "2027-10-01", "fecha_deposito": "2027-10-01"}', '{}', '272740001', '0110')), pg_temp.ing(pg_temp.pdf('80000001', 'j2', '{"corte_en": "2027-10-02T05:00:00-06:00", "fecha_cierre": "2027-10-02", "fecha_deposito": "2027-10-02"}', '{}', '272750500', '0210'));
select pg_temp.r('J01 00:01 es de la jornada anterior; 05:00 y 23:01, del mismo día', (select array_agg(jornada order by corte_en) from public.datafono_liquidaciones where terminal = '80000001') = array[date '2027-09-28', '2027-09-30', '2027-10-02']);

-- ── P · permisos con el JWT de cada rol ──
create temp table _t350 on commit drop as select unnest(array['datafono_terminales', 'datafono_liquidaciones', 'datafono_liquidacion_lineas', 'datafono_versiones', 'datafono_tasas', 'datafono_ingesta_bitacora', 'datafono_ingesta_latido']) t;
select pg_temp.como('service', $$public.datafono_latido('prueba')$$);
insert into public.datafono_tasas values ('p350a', '2027-01-01', 0.0531, 0.0176, 0.018, 0.018), ('p350b', '2027-01-01', 0.0531, 0.0176, 0.018, 0.018);
create function pg_temp.ve(p_quien text, p_t text) returns text language sql as $f$ select coalesce(v ->> 'error', v #>> '{}') from (select pg_temp.como(p_quien, format('(select count(*) from public.%I)', p_t)) v) q $f$;
select pg_temp.r('P01 cajero, salonero y owner inactivo: CERO filas de toda tabla', bool_and(pg_temp.ve(q, t) = '0'), string_agg(q || ' ' || t || ' ' || pg_temp.ve(q, t), ' · ') filter (where pg_temp.ve(q, t) <> '0')) from _t350, unnest(array['CA', 'SA', 'IN']) q;
select pg_temp.r('P02 anon: sin permiso en ninguna', bool_and(left(pg_temp.ve(null, t), 5) = '42501')) from _t350;
select pg_temp.r('P03 owner y contador ven todo', bool_and(pg_temp.ve('OW', t) = pg_temp.ve('CO', t) and pg_temp.ve('OW', t) ~ '^[1-9]'), string_agg(t || pg_temp.ve('OW', t), ' ')) from _t350;
select pg_temp.r('P04 manager: solo liquidaciones, líneas y tasas de SU local', pg_temp.como('MA', '(select array_agg(distinct location_id) from public.datafono_liquidaciones)') = '["p350a"]' and pg_temp.como('MB', '(select array_agg(distinct location_id) from public.datafono_liquidaciones)') = '["p350b"]'
  and pg_temp.ve('MB', 'datafono_liquidacion_lineas') = '4' and pg_temp.ve('MB', 'datafono_tasas') = '1'
  and (select bool_and(pg_temp.ve('MA', t) = '0') from _t350 where t in ('datafono_terminales', 'datafono_versiones', 'datafono_ingesta_bitacora', 'datafono_ingesta_latido')));
select pg_temp.r('P05 manager sin local asignado: nada', bool_and(pg_temp.ve('MS', t) = '0')) from _t350;
select pg_temp.r('P06 nadie escribe por la API, ni el owner', bool_and(not has_table_privilege(r, 'public.' || t, p))) from _t350, unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update', 'delete', 'truncate']) p;
select pg_temp.r('P07 las funciones de la Edge no las ejecuta ningún usuario', bool_and(not has_function_privilege(r, f, 'execute')) and bool_and(has_function_privilege('service_role', f, 'execute'))) from unnest(array['anon', 'authenticated']) r,
  unnest(array['public.datafono_ingestar(jsonb)', 'public.datafono_resumen_anotar(text,text,text,date,date)', 'public.datafono_bitacora_error(text,text,text,text)', 'public.datafono_latido(text)', 'public.datafono_por_releer(integer,integer)']) f;
select pg_temp.r('P08 el control: owner y contador; al resto, 42501', pg_temp.como('OW', 'public.datafono_control()') = pg_temp.como('CO', 'public.datafono_control()') and pg_temp.err(pg_temp.como('OW', 'public.datafono_control()')) = '-'
  and (select bool_and(pg_temp.err(pg_temp.como(q, 'public.datafono_control()')) = '42501') from unnest(array['MA', 'CA', 'SA', 'IN', null]) q));
select pg_temp.r('P09 el bucket es privado y sin políticas que lo nombren', (select not public and file_size_limit = 512000 from storage.buckets where id = 'liq-pdf') and not exists (select 1 from pg_policies where schemaname = 'storage' and coalesce(qual, '') || coalesce(with_check, '') like '%liq-pdf%'));

-- ── S · pantalla de control ──
select pg_temp.ing(pg_temp.pdf('80000005', 's1')), pg_temp.como('service', $$public.datafono_bitacora_error('prueba', 'envio-0001', null, 'el adjunto no es un PDF')$$);
create temp table _s350 on commit drop as select pg_temp.como('CO', 'public.datafono_control()') v;
select pg_temp.r('S01 sin leer, sin local, versiones, errores y latido', v ->> 'sin_leer_total' = (select count(*)::text from public.datafono_liquidaciones where estado = 'revisar') and v ->> 'sin_leer_total' <> '0'
  and v -> 'sin_local' = '[{"terminal": "80000005", "lotes": 1, "desde": "2027-09-28", "hasta": "2027-09-28"}]' and jsonb_array_length(v -> 'versiones') = 3
  and v #>> '{errores,0,motivo}' = 'el adjunto no es un PDF' and v #>> '{latidos,0,fuente}' = 'prueba', v::text) from _s350;
select pg_temp.r('S02 el mes de lo que no se leyó sale incompleto, por fecha de depósito', (select x from jsonb_array_elements(v -> 'meses') x where x ->> 'mes' = '2027-09')
  @> jsonb_build_object('sin_local', 1, 'sin_leer', (select count(*) from public.datafono_liquidaciones where estado = 'revisar')), v ->> 'meses') from _s350;
select pg_temp.r('S03 no trae un solo monto', v::text !~ '110000|100243|monto|neto') from _s350;

-- ── W · dar por vista una sin leer ──
create temp table _w350 on commit drop as select id from public.datafono_liquidaciones where estado = 'revisar' order by id limit 1;
create function pg_temp.vista(p_quien text, p_motivo text, p_id uuid default null) returns jsonb language sql as $f$ select pg_temp.como(p_quien, format('public.datafono_dar_por_vista(%L, %L)', coalesce(p_id, (select id from _w350)), p_motivo)) $f$;
select pg_temp.r('W01 manager, cajero, owner inactivo y anon: no pueden', bool_and(pg_temp.err(pg_temp.vista(q, 'no es una liquidación')) = '42501')) from unnest(array['MA', 'CA', 'IN', null]) q;
select pg_temp.r('W02 pide motivo, y solo vale para una sin leer', pg_temp.err(pg_temp.vista('CO', 'ab')) = '22023' and pg_temp.err(pg_temp.vista('CO', 'no es', (select id from public.datafono_liquidaciones where estado = 'ok' limit 1))) = 'P0001');
create temp table _wa on commit drop as select pg_temp.como('CO', 'public.datafono_control()') v, pg_temp.mes('p350a') + pg_temp.mes('p350b') plata;
select pg_temp.haz(pg_temp.vista('CO', 'no es una liquidación'));
create temp table _wd on commit drop as select pg_temp.como('CO', 'public.datafono_control()') v, pg_temp.mes('p350a') + pg_temp.mes('p350b') plata;
select pg_temp.r('W03 sale del rojo y no suma: sigue «revisar», sin montos, con quién y por qué', (d.v ->> 'sin_leer_total')::int = (a.v ->> 'sin_leer_total')::int - 1 and d.plata = a.plata and d.v #>> '{vistas,0,vista_motivo}' = 'no es una liquidación'
  and d.v #>> '{vistas,0,mes}' = '2027-09' and (select (x ->> 'vistas')::int = 1 from jsonb_array_elements(d.v -> 'meses') x where x ->> 'mes' = '2027-09')
  and (select estado = 'revisar' and monto is null and vista_por = pg_temp.k('CO') from public.datafono_liquidaciones where id = (select id from _w350)), d.v::text) from _wa a, _wd d;
select pg_temp.haz(pg_temp.vista('OW', null));
select pg_temp.r('W04 se puede deshacer', pg_temp.como('CO', 'public.datafono_control()') ->> 'sin_leer_total' = (select v ->> 'sin_leer_total' from _wa));

create temp table _wv on commit drop as select id from public.datafono_versiones where resuelta_en is null order by id limit 1;
select pg_temp.haz(pg_temp.vista('CO', 'es la misma, reenviada', (select id from _wv)));
select pg_temp.r('W05 una versión pendiente también se da por vista: sale de la lista, no cambia la plata y no figura en ningún mes', pg_temp.mes('p350a') + pg_temp.mes('p350b') = (select plata from _wa)
  and jsonb_array_length(v -> 'versiones') = (select jsonb_array_length(v -> 'versiones') - 1 from _wa) and v #>> '{vistas,0,vista_motivo}' = 'es la misma, reenviada' and v #> '{vistas,0,mes}' = 'null'
  and (select resuelta_por = pg_temp.k('CO') from public.datafono_versiones where id = (select id from _wv)), v::text) from (select pg_temp.como('CO', 'public.datafono_control()') v) q;
select pg_temp.haz(pg_temp.vista('CO', null, (select id from _wv)));
select pg_temp.r('W06 y se deshace', pg_temp.como('CO', 'public.datafono_control()') -> 'versiones' = (select v -> 'versiones' from _wa));
insert into public.datafono_versiones (lote, pdf_sha256, pdf_path, parser_version, resuelta_en, resolucion) values ('272712301800000091882809', repeat('b', 64), repeat('b', 64) || '.pdf', 1, now(), 'la reemplazó una leída bien');
select pg_temp.r('W07 el rastro que dejó la app no se reabre', pg_temp.err(pg_temp.vista('OW', null, (select id from public.datafono_versiones where pdf_sha256 = repeat('b', 64)))) = 'P0001');

-- ── Z · lo vivo no cambió y la vuelta atrás no deja nada ──
select pg_temp.r('Z01 ninguna función que ya existía cambió (la 067 incluida)', not exists (select 1 from _antes350 a left join pg_proc p on p.oid = to_regprocedure(a.f) where md5(p.prosrc) is distinct from a.h or p.proacl::text is distinct from a.acl)
  and (select count(*) = 3 from _antes350 where f ~ '^(public\.)?pos_ventas_(tickets_rango|lineas|latido)\('));
select pg_temp.r('Z02 ninguna función nueva nombra pos_ndf_, cash_ ni medios de pago', not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like '%datafono%' and prosrc ~ 'pos_ndf_|cash_|tarjeta_crc|tip_'));
do $d$ begin
  begin
-- @@350R@@
    perform pg_temp.r('Z03 con liquidaciones guardadas, la vuelta atrás se para', false);
  exception when raise_exception then perform pg_temp.r('Z03 con liquidaciones guardadas, la vuelta atrás se para', sqlerrm like '%hay liquidaciones guardadas%', sqlerrm); end;
end $d$;
drop function pg_temp.fila(text);   -- depende del tipo de la tabla
set local datafono.borrar = 'si';
-- @@350R2@@
select pg_temp.r('Z04 con firma, no queda ni una tabla ni una función', not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relname like 'datafono%') and not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname like '%datafono%'));

select n, case when ok then 'ok' else 'FALLA' end, caso, case when ok then null else left(detalle, 400) end from _r350 order by n;
select format('RESUMEN %s/%s', count(*) filter (where ok), count(*)) from _r350;
rollback;
